// Artist guide: what an ideal source sheet looks like for each body plan —
// an annotated example, a checklist, a downloadable template (guide layer),
// a clean example sheet that imports perfectly, and a check of the sheet
// that is currently loaded.
import { PLAN_INFO, creatureShapes, humanShapes } from './bodyplans.js';

// ---------------------------------------------------------------------------
// Art colours (a plausible painted character, not part colours)
// ---------------------------------------------------------------------------

const INK = '#1c1410';
const ART = {
  skin: '#f1c9a5', hair: '#6b4326', shirt: '#4f7cc4', shirtDark: '#3d63a3', pants: '#3f4a63', boots: '#5a3b28',
  fur: '#c08a56', furFar: '#94663c', mane: '#4b2e1a',
  spider: '#4a4266', spiderDark: '#332d4a', chitin: '#5b9a52', chitinFar: '#3f6f39',
  feather: '#e0ad45', featherFar: '#b98a2c', beak: '#f59e0b', wing: '#dbe4ee', wingFar: '#b9c4d2', tail: '#b5763f',
};

function artColor(kind, id, back = false) {
  if (kind === 'humanoid' || kind === 'wings' || kind === 'tail') {
    if (id.startsWith('wing')) return ART.wing;
    if (id.startsWith('tail')) return ART.tail;
    if (id === 'head') return back ? ART.hair : ART.skin;
    if (id === 'hair') return ART.hair;
    if (id === 'neck' || id.startsWith('palm') || id.startsWith('hand')) return ART.skin;
    if (id === 'torso') return back ? ART.shirtDark : ART.shirt;
    if (id.startsWith('arm') || id.startsWith('forearm')) return ART.shirt;
    if (id.startsWith('foot')) return ART.boots;
    return ART.pants;
  }
  if (kind === 'quadruped') {
    if (id === 'tail') return ART.mane;
    return id.endsWith('_l') ? ART.furFar : ART.fur;
  }
  if (kind === 'spider') return id === 'abdomen' ? ART.spiderDark : id === 'head' ? '#f87171' : ART.spider;
  if (kind === 'insect') return id.endsWith('_l') ? ART.chitinFar : ART.chitin;
  if (kind === 'bird') {
    if (id === 'head') return ART.feather;
    if (id.startsWith('leg')) return ART.beak;
    if (id === 'wing_l') return ART.featherFar;
    return ART.feather;
  }
  return '#94a3b8';
}

/** Shapes of a kind in draw order (humanoid front/back, creatures from bodyplans). */
function shapesOf(kind, opts = {}) {
  if (kind === 'humanoid') return humanShapes(opts);
  return creatureShapes(kind);
}

/** Paints shapes as finished art (flat colours, dark outline). */
function artGroup(kind, { back = false, stroke = 1.4, fill = null, strokeColor = INK, opacity = 1 } = {}) {
  let out = '';
  for (const [id, shape] of shapesOf(kind, { back })) {
    if (id === 'face') {
      if (!fill) out += shape;
      continue;
    }
    const f = fill ?? artColor(kind, id, back);
    out += shape.replace(/<(path|ellipse|circle|rect)/g, `<$1 fill="${f}" stroke="${strokeColor}" stroke-width="${stroke}" stroke-linejoin="round"`);
  }
  return opacity < 1 ? `<g opacity="${opacity}">${out}</g>` : out;
}

const FIG = {
  humanoid: { w: 120, h: 170, ground: 161, top: 8 },
  quadruped: { w: 170, h: 120, ground: 110, top: 6 },
  spider: { w: 170, h: 120, ground: 110, top: 14 },
  insect: { w: 170, h: 120, ground: 110, top: 18 },
  bird: { w: 150, h: 120, ground: 110, top: 20 },
  wings: { w: 120, h: 170, ground: 161, top: 8 },
  tail: { w: 126, h: 170, ground: 161, top: 8 },
};

// ---------------------------------------------------------------------------
// Per-plan content: layout of the ideal sheet, callouts and checklist
// ---------------------------------------------------------------------------

const COMMON_DO = {
  alpha: 'Export as <b>PNG with real transparency</b>. A flat, single-colour background works too; a painted checkerboard works but costs edge quality.',
  margin: 'Leave <b>≥ 40 px of empty space</b> around every figure and <b>≥ 20 px</b> between figures and loose pieces — nothing may touch.',
  text: 'Labels and notes are fine, but keep them <b>well away from the art</b> (they are detected and ignored).',
  size: 'Make the figure <b>at least ~600 px tall</b> (the puppet is exported at 550 px by default). Bigger is better.',
  outline: 'Keep one consistent outline. No cast shadows, ground shadows, glows or motion lines touching the figure.',
};

const GUIDES = {
  humanoid: {
    title: 'Humanoid — front + back',
    figures: [{ kind: 'humanoid', label: 'FRONT' }, { kind: 'humanoid', label: 'BACK', back: true }],
    loose: [
      { kind: 'humanoid', ids: ['palm_l', 'forearm_l'], label: 'hand + forearm' },
      { kind: 'humanoid', ids: ['foot_r', 'shin_r'], label: 'foot + shin' },
    ],
    callouts: [
      { n: 1, at: 'sheet', x: 0.03, y: 0.06, text: COMMON_DO.alpha },
      { n: 2, fig: 0, x: 34, y: 62, text: '<b>Arms a little away from the body</b> (an A-pose, 20–30°): a clear gap under each armpit, hands not touching the hips.' },
      { n: 3, fig: 0, x: 60, y: 120, text: '<b>A gap between the legs</b> from the crotch down; feet side by side, not overlapping.' },
      { n: 4, fig: 1, x: 60, y: 161, text: '<b>Front and back at the same size</b>, feet on the <b>same ground line</b>, heads at the same height. No back drawing? The front is mirrored.' },
      { n: 5, at: 'gap', text: COMMON_DO.margin },
      { n: 6, at: 'loose', text: '<b>Optional loose pieces</b> (hands, feet, back hair, a cape): drawn separately, with a bit of <b>extra overlap painted</b> where they disappear into the body — that hidden part shows when the joint rotates.' },
    ],
    extra: [
      'Face <b>straight ahead or three-quarter</b>; a 3/4 view walks toward the side it faces (set “Character faces” when saving).',
      'Hair, capes, tails and soft parts that should move: make them <b>readable shapes</b> with their own outline — not painted into the body.',
      'Elbows and knees straight or slightly bent; the tool bends them for you.',
      COMMON_DO.size,
      COMMON_DO.text,
      COMMON_DO.outline,
    ],
  },
  quadruped: {
    title: 'Four legs — side view',
    figures: [{ kind: 'quadruped', label: 'SIDE' }],
    loose: [
      { kind: 'quadruped', ids: ['front_leg_l'], label: 'far front leg' },
      { kind: 'quadruped', ids: ['hind_leg_l'], label: 'far hind leg' },
    ],
    callouts: [
      { n: 1, at: 'sheet', x: 0.03, y: 0.06, text: COMMON_DO.alpha },
      { n: 2, fig: 0, x: 112, y: 88, text: '<b>Near and far legs a little apart</b> — the far legs peek out behind, they don’t hide under the near ones. Far legs may be a shade darker.' },
      { n: 3, fig: 0, x: 84, y: 110, text: 'All <b>hooves / paws on one ground line</b>, legs straight-ish (standing, not mid-stride).' },
      { n: 4, fig: 0, x: 140, y: 36, text: '<b>Head and neck clear</b> of the front legs; the tail clear of the hind legs.' },
      { n: 5, at: 'loose', text: '<b>Best:</b> also draw the <b>far legs complete</b> as loose pieces — in the pose they are half hidden, but the puppet needs the whole leg when it walks.' },
    ],
    extra: ['Face the way the animal should walk (right is the default).', COMMON_DO.margin, COMMON_DO.size + ' For animals: ~900 px long.', COMMON_DO.text, COMMON_DO.outline],
  },
  spider: {
    title: 'Spider — front view',
    figures: [{ kind: 'spider', label: 'FRONT' }],
    loose: [{ kind: 'spider', ids: ['leg2_r'], label: 'a spare leg' }],
    callouts: [
      { n: 1, at: 'sheet', x: 0.03, y: 0.06, text: COMMON_DO.alpha },
      { n: 2, fig: 0, x: 22, y: 80, text: '<b>Legs spread out, never crossing</b> each other — a little air between every leg.' },
      { n: 3, fig: 0, x: 85, y: 54, text: 'A visible <b>waist</b> between body and abdomen so the abdomen can be cut off cleanly.' },
      { n: 4, fig: 0, x: 130, y: 110, text: '<b>Symmetric</b> left and right, all leg tips on one ground line.' },
    ],
    extra: [COMMON_DO.margin, COMMON_DO.size, COMMON_DO.text, COMMON_DO.outline],
  },
  insect: {
    title: 'Insect — side view',
    figures: [{ kind: 'insect', label: 'SIDE' }],
    loose: [{ kind: 'insect', ids: ['leg2_l'], label: 'far leg' }],
    callouts: [
      { n: 1, at: 'sheet', x: 0.03, y: 0.06, text: COMMON_DO.alpha },
      { n: 2, fig: 0, x: 96, y: 96, text: '<b>Six legs visible</b>: three near legs in front, three far legs behind — not crossing each other.' },
      { n: 3, fig: 0, x: 112, y: 50, text: '<b>Head, thorax and abdomen</b> clearly separated by narrow joints.' },
      { n: 4, fig: 0, x: 140, y: 22, text: 'Antennae and wings: either part of the head / drawn as loose pieces — not overlapping the legs.' },
    ],
    extra: [COMMON_DO.margin, COMMON_DO.size, COMMON_DO.text, COMMON_DO.outline],
  },
  bird: {
    title: 'Bird — side view',
    figures: [{ kind: 'bird', label: 'SIDE' }],
    loose: [{ kind: 'bird', ids: ['wing_l'], label: 'open wing' }],
    callouts: [
      { n: 1, at: 'sheet', x: 0.03, y: 0.06, text: COMMON_DO.alpha },
      { n: 2, fig: 0, x: 70, y: 60, text: 'The <b>near wing outlined over the body</b>, the far wing peeking out behind.' },
      { n: 3, fig: 0, x: 76, y: 100, text: '<b>Both legs visible</b> with a gap, feet on the ground line.' },
      { n: 4, fig: 0, x: 20, y: 48, text: '<b>Tail feathers</b> as their own shape.' },
      { n: 5, at: 'loose', text: 'Optional: the <b>wings drawn open</b> as loose pieces for big flapping.' },
    ],
    extra: [COMMON_DO.margin, COMMON_DO.size, COMMON_DO.text, COMMON_DO.outline],
  },
  custom: {
    title: 'Wings & tails (any character)',
    figures: [{ kind: 'wings', label: 'WINGS' }, { kind: 'tail', label: 'TAIL' }],
    loose: [],
    callouts: [
      { n: 1, fig: 0, x: 14, y: 40, text: '<b>Wings spread out from behind the shoulders</b>, both visible in the front view, not overlapping the arms.' },
      { n: 2, fig: 0, x: 40, y: 62, text: 'Paint the wing root a little further <b>behind the body</b> (on a loose piece) so beating never opens a gap.' },
      { n: 3, fig: 1, x: 104, y: 140, text: 'A <b>tail beside the legs</b>, not crossing them. Long tails: one smooth shape — it is cut in two pieces for a nicer swing.' },
    ],
    extra: [COMMON_DO.alpha, COMMON_DO.margin, COMMON_DO.outline],
  },
};

const TABS = [
  ['humanoid', '🧍 Humanoid'], ['layered', '👕 Layered (outfits)'], ['quadruped', '🐎 Four legs'], ['spider', '🕷️ Spider'],
  ['insect', '🐜 Insect'], ['bird', '🐦 Bird'], ['custom', '🪽 Wings & tails'],
];

/**
 * Layered sheets (docs/puppets/layers-and-outfits.md): a bare base body plus every garment drawn
 * separately, so the puppet can wear any outfit. Shown with the real example sheet.
 */
export const LAYERED_GUIDE = {
  title: 'Hero (Layered) — base bodysuit + separate neck, head, hair & gear',
  example: 'Examples/hero-man-full-example.jpg',
  callouts: [
    '<b>Column 1 / 4: the Hero base body</b>, front and back — headless body in a <b>neutral mid-tone matte bodysuit (#808080)</b> with <b>very short sleeves</b> (bare forearms/hands) and <b>very short leg covers</b> (bare lower thighs/shins/feet). Neutral A-pose (arms 20–30° away from torso, clear leg gap, shared ground line).',
    '<b>Separate Neck &amp; Bald Head</b> — detached <b>neck</b> (front + back, with slight top/bottom overlap margin) and detached <b>bald, blank-face head</b> (front + back, solid skin color only).',
    '<b>Separate Hair &amp; Clothing</b> — <b>hair</b> (front + back, back hair 100% solid with no head cutout), <b>shirt</b>, <b>pants</b>, <b>cloak</b> (sleeveless front collar + back cape) vs. <b>jacket</b> (sleeved), and optional <b>hat</b>. Keep neck/waist/cuff openings hollow with ZERO skin drawn inside.',
    '<b>4-Piece Boots &amp; Gloves (2×2 grid)</b> — Top-Left = Left Front, Top-Right = Right Front, Bottom-Left = Left Back, Bottom-Right = Right Back.',
    'Draw every garment <b>exactly at the size it is worn</b> on that body, with wide #FFFFFF padding around each island (no bounding boxes touching).',
  ],
  extra: [
    'Use the <b>Prompt Generator</b> in the header to generate standardized Hero or Gear prompts ready to paste into your agent or run with Gemini.',
    'Other Hero bodies can wear these garments: they are resized per bone to each body (standard, slim, curvy, stout).',
    COMMON_DO.alpha,
    COMMON_DO.margin,
    COMMON_DO.size,
    COMMON_DO.outline,
  ],
};

function layeredHtml(opts, checks) {
  const g = LAYERED_GUIDE;
  const src = `/api/sprite?path=${encodeURIComponent(g.example)}`;
  return `
      <div class="ag-body">
        <div class="ag-left">
          <h3>${g.title}</h3>
          <img class="ag-sheet" src="${src}" alt="Example layered sheet" style="width:600px;max-width:100%" />
          <ol class="ag-callouts">${g.callouts.map((t, i) => `<li><span class="num">${i + 1}</span><span>${t}</span></li>`).join('')}</ol>
        </div>
        <div class="ag-right">
          <h4>Also</h4>
          <ul class="ag-list">${g.extra.map((t) => `<li>${t}</li>`).join('')}</ul>
          <h4>Files for the artist</h4>
          <div class="ag-dl">
            <a class="ghost" href="${src}" download="layered-example.jpg"><button class="ghost">⬇ Example sheet</button></a>
            <button class="ghost" data-act="example2">⬇ Second example</button>
            ${opts.onTryLibrary ? '<button class="pg" data-act="try-layered">▶ Try the example here</button>' : ''}
          </div>
          ${checks.length ? `<h4>Your sheet</h4><ul class="ag-check">${checks.map((c) => `<li class="${c.level}">${c.text}</li>`).join('')}</ul>` : ''}
        </div>
      </div>`;
}

// ---------------------------------------------------------------------------
// Sheet composition (shared by the illustration, template and example)
// ---------------------------------------------------------------------------

/**
 * Lays out the figures and the loose-parts box on a sheet of `W × H` px.
 * Returns placements { x, y, s } per figure (s = px per figure unit).
 */
function composeSheet(guide, W, H, { margin = 0.06, looseShare = 0.26, labelSpace = 0 } = {}) {
  const hasLoose = guide.loose.length > 0;
  const m = Math.round(Math.min(W, H) * margin);
  const figArea = { x: m, y: m, w: (hasLoose ? W * (1 - looseShare) : W) - 2 * m, h: H - 2 * m - labelSpace };
  const n = guide.figures.length;
  const gap = m;
  const cellW = (figArea.w - gap * (n - 1)) / n;
  const fig0 = FIG[guide.figures[0].kind];
  const s = Math.min(cellW / Math.max(...guide.figures.map((f) => FIG[f.kind].w)), figArea.h / fig0.h);
  const groundY = figArea.y + (figArea.h + fig0.h * s) / 2 - (fig0.h - fig0.ground) * s;
  const figs = guide.figures.map((f, i) => {
    const d = FIG[f.kind];
    const cx = figArea.x + cellW * i + gap * i + cellW / 2;
    return { ...f, s, x: cx - (d.w * s) / 2, y: groundY - d.ground * s, w: d.w * s, h: d.h * s };
  });
  const loose = hasLoose ? { x: W * (1 - looseShare) + m * 0.2, y: m, w: W * looseShare - m * 1.2, h: H - 2 * m } : null;
  return { figs, loose, groundY, topY: groundY - (fig0.ground - fig0.top) * s, margin: m, s };
}

function figureSvg(f, opts) {
  return `<g transform="translate(${f.x.toFixed(1)} ${f.y.toFixed(1)}) scale(${f.s.toFixed(4)})">${artGroup(f.kind, { back: f.back, ...opts })}</g>`;
}

/** Rough bounding box of SVG shape strings (paths with absolute coords, ellipses, circles, rects). */
function shapesBBox(shapes) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const grow = (x, y) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  const num = (str, name) => Number((str.match(new RegExp(`\\b${name}="([-\\d.]+)"`)) || [])[1] || 0);
  for (const [, shape] of shapes) {
    for (const m of shape.matchAll(/<(path|ellipse|circle|rect)\b[^>]*>/g)) {
      const t = m[0];
      if (m[1] === 'path') {
        const d = (t.match(/d="([^"]+)"/) || [])[1] || '';
        const nums = d.match(/-?\d+(\.\d+)?/g)?.map(Number) || [];
        for (let i = 0; i + 1 < nums.length; i += 2) grow(nums[i], nums[i + 1]);
      } else if (m[1] === 'rect') {
        grow(num(t, 'x'), num(t, 'y'));
        grow(num(t, 'x') + num(t, 'width'), num(t, 'y') + num(t, 'height'));
      } else {
        const rx = m[1] === 'circle' ? num(t, 'r') : num(t, 'rx');
        const ry = m[1] === 'circle' ? num(t, 'r') : num(t, 'ry');
        grow(num(t, 'cx') - rx, num(t, 'cy') - ry);
        grow(num(t, 'cx') + rx, num(t, 'cy') + ry);
      }
    }
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 1, h: 1 };
}

/** Loose pieces: single shapes re-drawn in the loose box, at the figure's scale, centred in their cell. */
function looseSvg(guide, lay, opts) {
  if (!lay.loose) return '';
  let out = '';
  const per = guide.loose.length;
  const top = lay.loose.y + lay.loose.h * 0.1;
  const cellH = (lay.loose.h * 0.85) / per;
  guide.loose.forEach((l, i) => {
    const shapes = shapesOf(l.kind).filter(([id]) => l.ids.includes(id));
    const bb = shapesBBox(shapes);
    const s = Math.min(lay.s, (cellH * 0.72) / bb.h, (lay.loose.w * 0.6) / bb.w);
    const x = lay.loose.x + lay.loose.w * 0.35 - (bb.w * s) / 2;
    const y = top + cellH * i + (cellH - bb.h * s) / 2;
    let body = '';
    for (const [id, shape] of shapes) {
      const f = opts.fill ?? artColor(l.kind, id);
      body += shape.replace(/<(path|ellipse|circle|rect)/g, `<$1 fill="${f}" stroke="${opts.strokeColor || INK}" stroke-width="${(((opts.stroke ?? 1.4) * lay.s) / s).toFixed(3)}" stroke-linejoin="round"`);
    }
    out += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${s.toFixed(4)}) translate(${-bb.x} ${-bb.y})">${body}</g>`;
    if (opts.labels) out += `<text x="${(lay.loose.x + lay.loose.w * 0.35).toFixed(1)}" y="${(y + bb.h * s + 10).toFixed(1)}" text-anchor="middle" class="${opts.labels}">${l.label}</text>`;
  });
  return out;
}

const CHECKER = `<defs><pattern id="agChecker" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#2b3545"/><rect width="8" height="8" fill="#364154"/><rect x="8" y="8" width="8" height="8" fill="#364154"/></pattern></defs>`;

/** The annotated "ideal sheet" illustration for a plan. */
export function idealSheetSvg(plan, { width = 560 } = {}) {
  const g = GUIDES[plan] || GUIDES.humanoid;
  const W = 560;
  const H = 300;
  const lay = composeSheet(g, W, H, { labelSpace: 12 });
  let s = CHECKER + `<rect width="${W}" height="${H}" rx="8" fill="url(#agChecker)"/>`;
  // guides: same height & ground line
  const x0 = lay.figs[0].x - 8;
  const x1 = lay.figs[lay.figs.length - 1].x + lay.figs[lay.figs.length - 1].w + 8;
  s += `<line x1="${x0}" x2="${x1}" y1="${lay.groundY}" y2="${lay.groundY}" class="ag-guide"/>`;
  if (lay.figs.length > 1) s += `<line x1="${x0}" x2="${x1}" y1="${lay.topY}" y2="${lay.topY}" class="ag-guide"/>`;
  for (const f of lay.figs) {
    s += figureSvg(f, { stroke: 1.4 });
    s += `<text x="${(f.x + f.w / 2).toFixed(1)}" y="${(H - 8).toFixed(1)}" text-anchor="middle" class="ag-label">${f.label}</text>`;
  }
  if (lay.loose) {
    s += `<rect x="${lay.loose.x}" y="${lay.loose.y}" width="${lay.loose.w}" height="${lay.loose.h}" rx="6" class="ag-box"/>`;
    s += `<text x="${lay.loose.x + 6}" y="${lay.loose.y + 13}" class="ag-label">loose pieces (optional)</text>`;
    s += looseSvg(g, lay, { stroke: 1.4, labels: 'ag-note' });
  }
  // gap arrow between the first two figures (margins)
  const gapCall = g.callouts.find((c) => c.at === 'gap');
  if (gapCall && lay.figs.length > 1) {
    const a = lay.figs[0].x + lay.figs[0].w;
    const b = lay.figs[1].x;
    const y = lay.groundY - (lay.groundY - lay.topY) * 0.45;
    s += `<path d="M${a + 2} ${y} H${b - 2} M${a + 6} ${y - 4} L${a + 2} ${y} L${a + 6} ${y + 4} M${b - 6} ${y - 4} L${b - 2} ${y} L${b - 6} ${y + 4}" class="ag-arrow"/>`;
  }
  // numbered callouts
  for (const c of g.callouts) {
    let x;
    let y;
    if (c.at === 'sheet') {
      x = W * c.x + 8;
      y = H * c.y + 6;
    } else if (c.at === 'gap') {
      if (lay.figs.length < 2) continue;
      x = (lay.figs[0].x + lay.figs[0].w + lay.figs[1].x) / 2;
      y = lay.groundY - (lay.groundY - lay.topY) * 0.45 - 12;
    } else if (c.at === 'loose') {
      if (!lay.loose) continue;
      x = lay.loose.x + lay.loose.w - 12;
      y = lay.loose.y + lay.loose.h - 12;
    } else {
      const f = lay.figs[c.fig];
      x = f.x + c.x * f.s;
      y = f.y + c.y * f.s;
    }
    s += `<g class="ag-call"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8"/><text x="${x.toFixed(1)}" y="${(y + 3.6).toFixed(1)}" text-anchor="middle">${c.n}</text></g>`;
  }
  return `<svg class="ag-sheet" viewBox="0 0 ${W} ${H}" width="${width}" height="${Math.round((width * H) / W)}" xmlns="http://www.w3.org/2000/svg">${s}</svg>`;
}

// ---------------------------------------------------------------------------
// Downloads: template (guide layer) and a clean example sheet
// ---------------------------------------------------------------------------

const SHEET_PX = { humanoid: [2048, 1280], quadruped: [2048, 1280], spider: [1800, 1280], insect: [2048, 1280], bird: [1800, 1280], custom: [2048, 1280] };

/** Guide layer as SVG (transparent; boxes, ground/height lines, faint silhouettes). */
export function templateSvg(plan) {
  const g = GUIDES[plan] || GUIDES.humanoid;
  const [W, H] = SHEET_PX[plan] || SHEET_PX.humanoid;
  const lay = composeSheet(g, W, H);
  const cyan = 'rgba(56,189,248,';
  let s = '';
  const font = 'font-family="Arial, Helvetica, sans-serif"';
  for (const f of lay.figs) {
    const pad = lay.margin * 0.6;
    s += `<rect x="${f.x - pad}" y="${lay.topY - pad}" width="${f.w + 2 * pad}" height="${lay.groundY - lay.topY + 2 * pad}" rx="18" fill="none" stroke="${cyan}0.6)" stroke-width="4" stroke-dasharray="18 12"/>`;
    s += `<text x="${f.x - pad + 10}" y="${lay.topY - pad - 14}" ${font} font-size="34" font-weight="700" fill="${cyan}0.85)">${f.label}</text>`;
    s += `<line x1="${f.x + f.w / 2}" x2="${f.x + f.w / 2}" y1="${lay.topY - pad}" y2="${lay.groundY + pad}" stroke="${cyan}0.35)" stroke-width="2" stroke-dasharray="6 10"/>`;
    s += figureSvg(f, { fill: `${cyan}0.10)`, strokeColor: `${cyan}0.55)`, stroke: 3 / f.s });
    if (f.kind === 'humanoid' && f === lay.figs[0]) {
      // head-height ticks (8 heads)
      const unit = (lay.groundY - lay.topY) / 8;
      for (let k = 0; k <= 8; k++) {
        const y = lay.topY + unit * k;
        s += `<line x1="${f.x - pad - 26}" x2="${f.x - pad}" y1="${y}" y2="${y}" stroke="${cyan}0.6)" stroke-width="3"/>`;
        if (k < 8) s += `<text x="${f.x - pad - 30}" y="${y + unit / 2 + 8}" ${font} font-size="22" text-anchor="end" fill="${cyan}0.6)">${k + 1}</text>`;
      }
    }
  }
  s += `<line x1="${lay.margin * 0.5}" x2="${(lay.loose ? lay.loose.x : W) - lay.margin * 0.3}" y1="${lay.groundY}" y2="${lay.groundY}" stroke="${cyan}0.8)" stroke-width="4"/>`;
  s += `<text x="${lay.margin * 0.5}" y="${lay.groundY + lay.margin * 0.6 + 34}" ${font} font-size="24" fill="${cyan}0.8)">ground line — every foot / paw / leg tip stands here</text>`;
  if (lay.figs.length > 1) {
    s += `<line x1="${lay.margin * 0.5}" x2="${(lay.loose ? lay.loose.x : W) - lay.margin * 0.3}" y1="${lay.topY}" y2="${lay.topY}" stroke="${cyan}0.5)" stroke-width="3" stroke-dasharray="14 10"/>`;
  }
  if (lay.loose) {
    s += `<rect x="${lay.loose.x}" y="${lay.loose.y}" width="${lay.loose.w}" height="${lay.loose.h}" rx="18" fill="none" stroke="${cyan}0.45)" stroke-width="4" stroke-dasharray="10 10"/>`;
    s += `<text x="${lay.loose.x + 16}" y="${lay.loose.y + 44}" ${font} font-size="30" font-weight="700" fill="${cyan}0.8)">LOOSE PIECES (optional)</text>`;
    s += `<text x="${lay.loose.x + 16}" y="${lay.loose.y + 80}" ${font} font-size="22" fill="${cyan}0.7)">paint a little extra where they join</text>`;
    s += looseSvg(g, lay, { fill: `${cyan}0.10)`, strokeColor: `${cyan}0.55)`, stroke: 3 / lay.s });
  }
  s += `<text x="${W / 2}" y="${H - 18}" ${font} font-size="24" text-anchor="middle" fill="${cyan}0.75)">GUIDE LAYER — draw on a layer above, hide this layer before exporting as PNG with transparency. Keep every shape ≥ 40 px apart.</text>`;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${s}</svg>`, width: W, height: H };
}

/** Where the example sheet puts its figures: [{ kind, x, y, s, … }] (px per diagram unit = s). */
export function exampleLayout(plan) {
  const g = GUIDES[plan] || GUIDES.humanoid;
  const [W, H] = SHEET_PX[plan] || SHEET_PX.humanoid;
  // the example has no loose pieces (a clean first import); "wings & tails" shows the winged figure
  const figures = plan === 'custom' ? g.figures.slice(0, 1) : g.figures;
  return { ...composeSheet({ ...g, figures, loose: [] }, W, H, { margin: 0.08 }), W, H };
}

/** A clean, importable example sheet (finished flat art on transparency). */
export function exampleSvg(plan) {
  const lay = exampleLayout(plan);
  const { W, H } = lay;
  let s = '';
  for (const f of lay.figs) s += figureSvg(f, { stroke: 6 / f.s });
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${s}</svg>`, width: W, height: H };
}

/** Rasterises an SVG string to a PNG blob. */
export async function svgToPngBlob(svg, width, height) {
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = rej;
    img.src = url;
  });
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  c.getContext('2d').drawImage(img, 0, 0, width, height);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

// ---------------------------------------------------------------------------
// Sheet check: how the loaded image compares to the ideal
// ---------------------------------------------------------------------------

/**
 * Scores the current sheet. `info`: { plan, width, height, bgMode, sticker,
 * captions, views: { front, back }, figureHeight, touchesEdge, warnings[] }.
 */
export function sheetCheck(info) {
  if (!info) return [];
  const out = [];
  const add = (level, text) => out.push({ level, text });
  if (info.bgMode === 'alpha') add('ok', 'Real transparency — the cleanest edges.');
  else if (info.bgMode === 'solid') add('ok', 'Solid background — removed by colour.');
  else if (info.bgMode === 'checker') add('warn', 'A checkerboard is painted into the image. It works, but exporting with real transparency gives cleaner edges.');
  if (info.figureHeight) {
    const h = Math.round(info.figureHeight);
    if (h >= 600) add('ok', `Figure is ${h} px tall — plenty of resolution.`);
    else if (h >= 380) add('warn', `Figure is ${h} px tall — sprites are upscaled a little. Aim for 600 px or more.`);
    else add('bad', `Figure is only ${h} px tall — it will look blurry when upscaled. Draw / export it larger.`);
  }
  const plan = info.plan || 'humanoid';
  if (info.views) {
    if (info.views.front && info.views.back) add('ok', 'Front and back views found.');
    else if (info.views.front) add(plan === 'humanoid' ? 'warn' : 'ok', plan === 'humanoid' ? 'Only a front view — the back will be a mirrored copy. Draw a back view for a proper turn-around.' : 'One view found — the other side is mirrored (fine for animals).');
    else add('bad', 'No figure found — check the Views & parts step.');
  }
  if (info.captions) add('ok', `${info.captions} text label${info.captions > 1 ? 's' : ''} found and ignored.`);
  if (info.touchesEdge) add('warn', 'The art touches the image border — leave an empty margin around it.');
  if (info.sticker) add('ok', 'Sticker border detected and rebuilt.');
  for (const w of (info.warnings || []).slice(0, 4)) add('warn', w);
  return out;
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

let modal = null;

/**
 * Opens the artist guide. opts: { plan, session (sheet-check info or null),
 * onTryExample(blob, name, plan) }.
 */
export function openArtGuide(opts = {}) {
  closeArtGuide();
  let tab = opts.plan && GUIDES[opts.plan] ? opts.plan : 'humanoid';
  modal = document.createElement('div');
  modal.className = 'ag-backdrop';
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeArtGuide();
  });
  const box = document.createElement('div');
  box.className = 'ag-modal';
  modal.append(box);
  document.body.append(modal);
  const onKey = (e) => {
    if (e.key === 'Escape') closeArtGuide();
  };
  window.addEventListener('keydown', onKey);
  modal.__onKey = onKey;

  const render = () => {
    const checks = opts.session ? sheetCheck(opts.session) : [];
    if (tab === 'layered') {
      box.innerHTML = `
      <div class="ag-head">
        <div><b>🎨 Artist guide</b> <span class="muted small">— what a sheet that cuts perfectly looks like</span></div>
        <button class="ghost small" data-act="close">✕ Close</button>
      </div>
      <div class="ag-tabs">${TABS.map(([id, label]) => `<button data-tab="${id}" class="${id === tab ? 'on' : ''}">${label}</button>`).join('')}</div>
      ${layeredHtml(opts, checks)}`;
      box.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; render(); }));
      box.querySelector('[data-act="close"]').addEventListener('click', closeArtGuide);
      box.querySelector('[data-act="example2"]').addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = '/api/sprite?path=' + encodeURIComponent('Examples/hero-woman-full-example.jpg');
        a.download = 'layered-example-2.jpg';
        a.click();
      });
      box.querySelector('[data-act="try-layered"]')?.addEventListener('click', () => {
        closeArtGuide();
        opts.onTryLibrary(LAYERED_GUIDE.example);
      });
      return;
    }
    const g = GUIDES[tab];
    box.innerHTML = `
      <div class="ag-head">
        <div><b>🎨 Artist guide</b> <span class="muted small">— what a sheet that cuts perfectly looks like</span></div>
        <button class="ghost small" data-act="close">✕ Close</button>
      </div>
      <div class="ag-tabs">${TABS.map(([id, label]) => `<button data-tab="${id}" class="${id === tab ? 'on' : ''}">${label}</button>`).join('')}</div>
      <div class="ag-body">
        <div class="ag-left">
          <h3>${g.title}</h3>
          ${idealSheetSvg(tab, { width: 600 })}
          <ol class="ag-callouts">${g.callouts.map((c) => `<li><span class="num">${c.n}</span><span>${c.text}</span></li>`).join('')}</ol>
        </div>
        <div class="ag-right">
          <h4>Also</h4>
          <ul class="ag-list">${g.extra.map((t) => `<li>${t}</li>`).join('')}</ul>
          <h4>Files for the artist</h4>
          <div class="ag-dl">
            <button data-act="template">⬇ Template (guide layer PNG)</button>
            <button class="ghost" data-act="template-svg">⬇ Template (SVG)</button>
            <button class="ghost" data-act="example">⬇ Example sheet</button>
            ${opts.onTryExample ? '<button class="pg" data-act="try">▶ Try the example here</button>' : ''}
          </div>
          <p class="small muted">The template is a transparent guide layer: boxes for each view, the shared ground line${tab === 'humanoid' ? ', head-height ticks' : ''} and faint silhouettes. Paint on a layer above it and hide it before exporting.</p>
          ${checks.length ? `<h4>Your sheet</h4><ul class="ag-check">${checks.map((c) => `<li class="${c.level}">${c.text}</li>`).join('')}</ul>` : ''}
        </div>
      </div>`;
    box.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; render(); }));
    box.querySelector('[data-act="close"]').addEventListener('click', closeArtGuide);
    const file = (kind) => `${tab}-${kind}`;
    box.querySelector('[data-act="template"]').addEventListener('click', async () => {
      const t = templateSvg(tab);
      download(await svgToPngBlob(t.svg, t.width, t.height), file('template.png'));
    });
    box.querySelector('[data-act="template-svg"]').addEventListener('click', () => {
      download(new Blob([templateSvg(tab).svg], { type: 'image/svg+xml' }), file('template.svg'));
    });
    box.querySelector('[data-act="example"]').addEventListener('click', async () => {
      const t = exampleSvg(tab);
      download(await svgToPngBlob(t.svg, t.width, t.height), file('example.png'));
    });
    box.querySelector('[data-act="try"]')?.addEventListener('click', async () => {
      const t = exampleSvg(tab);
      const blob = await svgToPngBlob(t.svg, t.width, t.height);
      closeArtGuide();
      opts.onTryExample(blob, file('example.png'), tab === 'custom' ? 'humanoid' : tab);
    });
  };
  render();
}

export function closeArtGuide() {
  if (!modal) return;
  window.removeEventListener('keydown', modal.__onKey);
  modal.remove();
  modal = null;
}

export { GUIDES as ART_GUIDES, PLAN_INFO };
