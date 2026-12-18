import { createRng, hashSeed } from './stageEngine.ts';

/**
 * Procedural "painted cardboard" cutout designs for the Stage Studio preview.
 *
 * There is no foliage art yet, so every cutout id is turned into a deterministic flat design in
 * a 2.5D cardboard papercraft style: chunky die-cut silhouettes, 2–3 flat paint tones, ink detail lines.
 * A design is resolution-free: polygons in card space where y runs 0 (base) → 1 (top) and
 * x spans [-aspect/2, aspect/2]. The renderer bakes it to a texture per card.
 *
 * Shipped to the browser alongside stageEngine (same rules: plain functions, no module state).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;
type Pt = [number, number];

export interface CardPart {
  /** 'body' parts form the die-cut silhouette; 'paint' parts are printed on the face only. */
  layer: 'body' | 'paint';
  /** Palette role used to colour the part. */
  role: 'main' | 'dark' | 'light' | 'trunk' | 'trunkDark' | 'accent' | 'ink' | 'white' | 'blush' | 'center';
  poly?: Pt[];
  /** Polyline (paint only), drawn with `width` (fraction of card height). */
  line?: Pt[];
  width?: number;
}

export interface CardDesign {
  archetype: string;
  aspect: number;
  parts: CardPart[];
}

export interface CutoutPalette {
  main: string;
  dark: string;
  light: string;
  trunk: string;
  trunkDark: string;
  accent: string;
  /** Flower heads: the disc / cup the face is printed on. */
  center: string;
  white: string;
  blush: string;
  /** Accent glows (embers, lava cracks, crystals). */
  accentGlow: boolean;
}

/** Maps a cutout (by id keywords, then kind) onto one of the design archetypes. */
export function cutoutArchetype(cut: Loose): string {
  const id = String((cut && cut.id) || '').toLowerCase();
  const kind = String((cut && cut.kind) || '').toLowerCase();
  function has(w: string): boolean {
    return id.indexOf(w) >= 0;
  }
  if (kind === 'tree') {
    if (has('icespire')) return 'icespire';
    if (has('pine')) return 'pine';
    if (has('saguaro')) return 'cactus';
    if (has('joshua')) return 'joshua';
    if (has('dead') || (has('charred') && !has('pine'))) return 'deadtree';
    if (has('birch')) return 'birch';
    return 'oak';
  }
  if (kind === 'rock') {
    if (has('crystal') || has('ice')) return 'crystal';
    if (has('spire') || has('basalt')) return 'spire';
    if (has('slab') || has('sandstone')) return 'slab';
    return 'boulder';
  }
  if (kind === 'flower') {
    for (const v of ['sunflower', 'tulip', 'bell', 'puff', 'cosmos', 'clover']) if (has(v)) return 'flower_' + v;
    return 'flower_daisy';
  }
  if (kind === 'grass') {
    if (has('tallblock') || has('block')) return 'grassblock';
    if (has('flower')) return 'flowers';
    if (has('succulent') || has('snowtuft')) return 'rosette';
    return 'tuft';
  }
  if (has('fern')) return 'fern';
  if (has('agave')) return 'agave';
  if (has('tumble')) return 'tumble';
  if (has('thorn')) return 'thorn';
  if (has('juniper')) return 'juniper';
  if (has('flower') || has('berry')) return 'flowerbush';
  return 'round';
}

/** Base paint (before epoch tint / HSV) chosen from the cutout's id keywords. */
export function cutoutPalette(cut: Loose): CutoutPalette {
  const id = String((cut && cut.id) || '').toLowerCase();
  const kind = String((cut && cut.kind) || '').toLowerCase();
  function has(w: string): boolean {
    return id.indexOf(w) >= 0;
  }
  const p: CutoutPalette = {
    main: '#4f9a3c', dark: '#2f6b2a', light: '#86c95e', trunk: '#7a5232', trunkDark: '#4e331f', accent: '#ffd34d',
    center: '#ffcf3f', white: '#ffffff', blush: '#ff8fb1', accentGlow: false,
  };
  if (kind === 'flower') {
    // leaves / stem stay green; petals (accent) and the face disc (center) come from the id
    Object.assign(p, { main: '#5fae4a', dark: '#3f8a3a', light: '#9fdc7a', accent: '#ffffff', center: '#ffd23f' });
    if (has('pink')) Object.assign(p, { accent: '#ff9ec4' });
    if (has('tulip')) Object.assign(p, { accent: '#ff5a6e', center: '#ff5a6e' });
    if (has('tulip') && has('yellow')) Object.assign(p, { accent: '#ffd447', center: '#ffd447' });
    if (has('sunflower')) Object.assign(p, { accent: '#ffc627', center: '#8a5a2e' });
    if (has('bell')) Object.assign(p, { accent: '#8fb3ff', center: '#8fb3ff' });
    if (has('puff')) Object.assign(p, { accent: '#ffffff', center: '#fff6e0' });
    if (has('cosmos')) Object.assign(p, { accent: '#c9a0ff', center: '#ffd23f' });
    if (has('clover')) Object.assign(p, { accent: '#ff9ec4', center: '#ffb7d5' });
    if (has('red')) Object.assign(p, { accent: '#ff5a6e' });
    if (has('blue')) Object.assign(p, { accent: '#8fb3ff' });
    return p;
  }
  if (has('tallblock') || (kind === 'grass' && has('block'))) {
    Object.assign(p, { main: '#e6bd3f', dark: '#b98f22', light: '#f7dc7a' });
    if (has('green')) Object.assign(p, { main: '#7cbf4a', dark: '#4f8f32', light: '#b5e07e' });
    return p;
  }
  if (kind === 'rock') {
    Object.assign(p, { main: '#8d929a', dark: '#5d626b', light: '#b7bcc3', accent: '#6f9a4a' });
    if (has('tan') || has('sandstone')) Object.assign(p, { main: '#cf9f66', dark: '#9a6d41', light: '#ecc58e', accent: '#b9774a' });
    if (has('basalt')) Object.assign(p, { main: '#4c4d57', dark: '#2e2f38', light: '#6d6f7c' });
    if (has('obsidian')) Object.assign(p, { main: '#2e2740', dark: '#17121f', light: '#6e5aa6', accent: '#a58cff' });
    if (has('lava')) Object.assign(p, { main: '#5a3a32', dark: '#35211c', light: '#7d5349', accent: '#ff7a2a', accentGlow: true });
    if (has('ice') || has('crystal')) Object.assign(p, { main: '#a9def5', dark: '#6aaed3', light: '#e6f8ff', accent: '#ffffff', accentGlow: has('crystal') });
    if (has('snowy')) Object.assign(p, { main: '#9aa3ad', dark: '#6b737d', light: '#eef4fa' });
    return p;
  }
  if (has('pine')) Object.assign(p, { main: '#2f7a4a', dark: '#1d5333', light: '#4fa36a' });
  if (has('snowpine')) Object.assign(p, { main: '#3b7568', dark: '#234c44', light: '#e9f3f6' });
  if (has('birch')) Object.assign(p, { main: '#9cc75a', dark: '#6b9a3a', light: '#d6ec8a', trunk: '#efe9dc', trunkDark: '#2c2a28' });
  if (has('saguaro')) Object.assign(p, { main: '#5d9a55', dark: '#3c6d3a', light: '#8cc47a', trunk: '#5d9a55', trunkDark: '#3c6d3a', accent: '#ffdf7a' });
  if (has('joshua')) Object.assign(p, { main: '#7e9a4a', dark: '#55702f', light: '#b3c874', trunk: '#8a6a45', trunkDark: '#5b432a' });
  if (has('dead')) Object.assign(p, { trunk: '#9a7a5a', trunkDark: '#6a5038' });
  if (has('charred')) Object.assign(p, { main: '#4a3f3a', dark: '#2a2220', light: '#6c5f58', trunk: '#3a2f2a', trunkDark: '#1d1714', accent: '#ff6a2a', accentGlow: true });
  if (has('ashwood') || has('ash_')) Object.assign(p, { main: '#9a948c', dark: '#6d6862', light: '#c9c3ba', trunk: '#5e5650', trunkDark: '#3a3430' });
  if (has('ember') || has('firefern')) Object.assign(p, { main: '#d9572b', dark: '#8f2a17', light: '#ffa04a', accent: '#ffd36a', accentGlow: true });
  if (has('dry') || has('tumble')) Object.assign(p, { main: '#b59a5a', dark: '#866a35', light: '#dcc486', trunk: '#8a6a45' });
  if (has('agave') || has('succulent')) Object.assign(p, { main: '#6f9f86', dark: '#4a735e', light: '#a3cdb4', accent: '#e0c46a' });
  if (has('frost') || has('snowtuft')) Object.assign(p, { main: '#7fb8ae', dark: '#4f8780', light: '#dff3f0' });
  if (has('juniper')) Object.assign(p, { main: '#4d7d5a', dark: '#2f5239', light: '#78a884', accent: '#6f7fc9' });
  if (has('snowberry')) Object.assign(p, { main: '#5d8a6a', dark: '#3a5f45', light: '#8ab596', accent: '#f6f7ff' });
  if (has('flower')) Object.assign(p, { accent: '#f07aa6' });
  if (has('thorn')) Object.assign(p, { main: '#7a4a3a', dark: '#4a2a20', light: '#a86a52', accent: '#e0c46a' });
  if (kind === 'grass' && has('ash')) Object.assign(p, { main: '#8f8a84', dark: '#5f5a55', light: '#c4beb6' });
  return p;
}

/** Regular-ish polygon approximating a circle with optional radial wobble. */
export function circlePoly(cx: number, cy: number, r: number, n: number, rng: Loose, wobble: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (1 + (rng ? rng.signed() * wobble : 0));
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

/** Tapered quad from (x0, y0) to (x1, y1) with start / end widths. */
export function limbPoly(x0: number, y0: number, x1: number, y1: number, w0: number, w1: number): Pt[] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  return [
    [x0 + (nx * w0) / 2, y0 + (ny * w0) / 2],
    [x1 + (nx * w1) / 2, y1 + (ny * w1) / 2],
    [x1 - (nx * w1) / 2, y1 - (ny * w1) / 2],
    [x0 - (nx * w0) / 2, y0 - (ny * w0) / 2],
  ];
}

/** Leaf / blade: pointed ellipse from base (x0, y0) along `angle` (radians from +y, clockwise). */
export function leafPoly(x0: number, y0: number, angle: number, length: number, width: number, n: number): Pt[] {
  const pts: Pt[] = [];
  const ux = Math.sin(angle);
  const uy = Math.cos(angle);
  const px = uy;
  const py = -ux;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const w = Math.sin(t * Math.PI) * width * 0.5;
    pts.push([x0 + ux * length * t + px * w, y0 + uy * length * t + py * w]);
  }
  for (let i = n - 1; i > 0; i--) {
    const t = i / n;
    const w = Math.sin(t * Math.PI) * width * 0.5;
    pts.push([x0 + ux * length * t - px * w, y0 + uy * length * t - py * w]);
  }
  return pts;
}

/** Star / spiky polygon. */
export function starPoly(cx: number, cy: number, rOuter: number, rInner: number, points: number, rng: Loose, rot: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = rot + (i / (points * 2)) * Math.PI * 2;
    const r = (i % 2 === 0 ? rOuter : rInner) * (1 + (rng ? rng.signed() * 0.15 : 0));
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

/**
 * A tiny kawaii face (eyes with sparkles, blush, smile) centred at (cx, cy) with radius r.
 */
export function cuteFace(cx: number, cy: number, r: number): CardPart[] {
  const parts: CardPart[] = [];
  const ex = r * 0.42;
  const ey = cy + r * 0.08;
  for (const side of [-1, 1]) {
    const eye: Pt[] = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      eye.push([cx + side * ex + Math.cos(a) * r * 0.15, ey + Math.sin(a) * r * 0.22]);
    }
    parts.push({ layer: 'paint', role: 'ink', poly: eye });
    parts.push({ layer: 'paint', role: 'white', poly: circlePoly(cx + side * ex - r * 0.05, ey + r * 0.1, r * 0.065, 8, null, 0) });
    const blush: Pt[] = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      blush.push([cx + side * r * 0.68 + Math.cos(a) * r * 0.2, cy - r * 0.22 + Math.sin(a) * r * 0.11]);
    }
    parts.push({ layer: 'paint', role: 'blush', poly: blush });
  }
  const mouth: Pt[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    mouth.push([cx - r * 0.2 + r * 0.4 * t, cy - r * 0.2 - Math.sin(t * Math.PI) * r * 0.16]);
  }
  parts.push({ layer: 'paint', role: 'ink', line: mouth, width: Math.max(0.008, r * 0.07) });
  return parts;
}

/**
 * Builds the deterministic flat design for a cutout. Same cutout id → same design.
 */
export function buildCardDesign(cut: Loose): CardDesign {
  const arch = cutoutArchetype(cut);
  const rng = createRng('design|' + String((cut && cut.id) || '') + '|' + hashSeed(arch));
  const parts: CardPart[] = [];
  function body(role: CardPart['role'], poly: Pt[]): void {
    parts.push({ layer: 'body', role, poly });
  }
  function paint(role: CardPart['role'], poly: Pt[]): void {
    parts.push({ layer: 'paint', role, poly });
  }
  function line(role: CardPart['role'], pts: Pt[], width: number): void {
    parts.push({ layer: 'paint', role, line: pts, width });
  }
  let aspect = 1;

  if (arch === 'oak' || arch === 'birch') {
    aspect = arch === 'birch' ? 0.62 : 0.86;
    const tw = arch === 'birch' ? 0.07 : 0.12;
    body('trunk', [[-tw, 0], [tw, 0], [tw * 0.6, 0.66], [-tw * 0.6, 0.66]]);
    body('trunk', limbPoly(0, 0.4, -0.15, 0.62, 0.05, 0.035));
    body('trunk', limbPoly(0, 0.46, 0.14, 0.66, 0.045, 0.035));
    const lumps: number = arch === 'birch' ? 5 : 7;
    const spreadX = aspect / 2 - 0.2;
    for (let i = 0; i < lumps; i++) {
      const t = lumps === 1 ? 0.5 : i / (lumps - 1);
      const cx = (t - 0.5) * 2 * spreadX * (0.75 + 0.25 * rng.next());
      const cy = 0.6 + 0.2 * Math.sin(t * Math.PI) + rng.signed() * 0.04;
      body('main', circlePoly(cx, cy, 0.15 + 0.06 * rng.next(), 14, rng, 0.05));
    }
    body('main', circlePoly(0, 0.8, 0.17, 14, rng, 0.05));
    for (let i = 0; i < 4; i++) paint('dark', circlePoly(rng.signed() * spreadX, 0.52 + 0.05 * rng.next(), 0.1, 12, rng, 0.08));
    for (let i = 0; i < 4; i++) paint('light', circlePoly(-0.1 + rng.signed() * spreadX * 0.6, 0.78 + 0.08 * rng.next(), 0.05 + 0.03 * rng.next(), 10, rng, 0.1));
    if (arch === 'birch') {
      for (let i = 0; i < 6; i++) {
        const y = 0.05 + i * 0.08 + rng.next() * 0.03;
        line('trunkDark', [[-0.05 + rng.next() * 0.03, y], [0.0 + rng.next() * 0.04, y + 0.005]], 0.012);
      }
    } else {
      line('trunkDark', [[-0.02, 0.04], [-0.03, 0.3]], 0.012);
      line('trunkDark', [[0.05, 0.1], [0.04, 0.24]], 0.01);
    }
  } else if (arch === 'pine') {
    aspect = 0.64;
    body('trunk', [[-0.05, 0], [0.05, 0], [0.04, 0.22], [-0.04, 0.22]]);
    const tiers = 4;
    for (let i = 0; i < tiers; i++) {
      const yb = 0.14 + i * 0.19;
      const half = (aspect / 2) * (1 - i * 0.2);
      const top = Math.min(1, yb + 0.36);
      const pts: Pt[] = [[0, top]];
      const teeth = 5;
      for (let k = 0; k <= teeth; k++) {
        const x = half - (2 * half * k) / teeth;
        pts.push([x, yb + (k % 2 === 0 ? 0 : 0.05) + rng.next() * 0.02]);
      }
      body('main', pts);
      paint('dark', [[0, top - 0.05], [half * 0.9, yb + 0.02], [half * 0.2, yb + 0.06]]);
    }
    line('light', [[-0.02, 0.95], [-0.12, 0.8]], 0.015);
  } else if (arch === 'cactus') {
    aspect = 0.6;
    body('trunk', [[-0.08, 0], [0.08, 0], [0.08, 0.92], [0.05, 0.98], [0, 1], [-0.05, 0.98], [-0.08, 0.92]]);
    const armL: Pt[] = [[-0.08, 0.42], [-0.2, 0.42], [-0.24, 0.47], [-0.24, 0.74], [-0.2, 0.78], [-0.16, 0.74], [-0.16, 0.5], [-0.08, 0.5]];
    const armR: Pt[] = [[0.08, 0.54], [0.19, 0.54], [0.23, 0.59], [0.23, 0.82], [0.19, 0.86], [0.15, 0.82], [0.15, 0.62], [0.08, 0.62]];
    body('trunk', armL);
    body('trunk', armR);
    line('trunkDark', [[-0.03, 0.03], [-0.03, 0.93]], 0.01);
    line('trunkDark', [[0.03, 0.03], [0.03, 0.93]], 0.01);
    line('trunkDark', [[-0.2, 0.5], [-0.2, 0.74]], 0.008);
    line('trunkDark', [[0.19, 0.62], [0.19, 0.82]], 0.008);
    paint('accent', circlePoly(0, 0.985, 0.03, 8, rng, 0.1));
  } else if (arch === 'deadtree') {
    aspect = 0.8;
    body('trunk', [[-0.09, 0], [0.09, 0], [0.05, 0.5], [-0.05, 0.5]]);
    const branches: Array<[number, number, number, number, number]> = [
      [0, 0.45, -0.28, 0.8, 0.05], [0, 0.5, 0.3, 0.88, 0.05], [0, 0.48, 0.02, 1.0, 0.05],
      [-0.16, 0.64, -0.36, 0.72, 0.025], [0.17, 0.7, 0.36, 0.68, 0.025], [0.01, 0.8, -0.12, 0.93, 0.02],
    ];
    for (const b of branches) body('trunk', limbPoly(b[0], b[1], b[2] + rng.signed() * 0.02, b[3], b[4], b[4] * 0.4));
    line('trunkDark', [[0.0, 0.05], [0.01, 0.42]], 0.014);
    paint('accent', circlePoly(0.02, 0.1, 0.015, 6, rng, 0.1));
  } else if (arch === 'joshua') {
    aspect = 0.82;
    body('trunk', [[-0.06, 0], [0.06, 0], [0.04, 0.45], [-0.04, 0.45]]);
    const tips: Pt[] = [[-0.28, 0.72], [-0.08, 0.9], [0.14, 0.82], [0.3, 0.62]];
    for (const tip of tips) {
      body('trunk', limbPoly(0, 0.42, tip[0], tip[1], 0.05, 0.035));
      body('main', starPoly(tip[0], tip[1] + 0.03, 0.1, 0.04, 9, rng, rng.next()));
      paint('dark', circlePoly(tip[0], tip[1] + 0.02, 0.035, 8, rng, 0.1));
    }
  } else if (arch === 'icespire') {
    aspect = 0.6;
    const shards: Array<[number, number, number]> = [[0, 1, 0.13], [-0.15, 0.7, 0.09], [0.16, 0.62, 0.09], [-0.24, 0.4, 0.06], [0.24, 0.36, 0.06]];
    for (const s of shards) {
      const x = s[0];
      const h = s[1];
      const w = s[2];
      body('main', [[x - w, 0], [x + w, 0], [x + w * 0.8, h * 0.8], [x, h], [x - w * 0.8, h * 0.8]]);
      paint('light', [[x - w * 0.6, 0.02], [x - w * 0.1, 0.02], [x - w * 0.05, h * 0.82], [x - w * 0.5, h * 0.78]]);
    }
  } else if (arch === 'round' || arch === 'flowerbush' || arch === 'juniper') {
    aspect = arch === 'juniper' ? 0.9 : 1.4;
    if (arch === 'juniper') {
      body('main', [[-0.4, 0], [0.4, 0], [0.3, 0.4], [0.12, 0.8], [0, 1], [-0.14, 0.78], [-0.32, 0.4]]);
      for (let i = 0; i < 5; i++) paint('dark', leafPoly(rng.signed() * 0.2, 0.1 + i * 0.15, rng.signed() * 0.6, 0.2, 0.08, 6));
    } else {
      const n = 6;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const cx = (t - 0.5) * (aspect - 0.5);
        const cy = 0.32 + 0.32 * Math.sin(t * Math.PI) + rng.signed() * 0.04;
        body('main', circlePoly(cx, cy, 0.24 + 0.06 * rng.next(), 16, rng, 0.04));
      }
      body('main', [[-aspect / 2 + 0.08, 0], [aspect / 2 - 0.08, 0], [aspect / 2 - 0.12, 0.2], [-aspect / 2 + 0.12, 0.2]]);
      for (let i = 0; i < 4; i++) paint('dark', circlePoly(rng.signed() * (aspect / 2 - 0.3), 0.14 + 0.08 * rng.next(), 0.14, 12, rng, 0.1));
      for (let i = 0; i < 3; i++) paint('light', circlePoly(-0.15 + rng.signed() * 0.3, 0.62 + 0.1 * rng.next(), 0.07, 10, rng, 0.1));
    }
    if (arch === 'flowerbush') {
      for (let i = 0; i < 9; i++) {
        const cx = rng.signed() * (aspect / 2 - 0.22);
        const cy = 0.2 + 0.55 * rng.next();
        paint('accent', starPoly(cx, cy, 0.055, 0.03, 5, null, rng.next()));
        paint('light', circlePoly(cx, cy, 0.018, 6, null, 0));
      }
    }
    const cutId = String((cut && cut.id) || '');
    if (cutId.indexOf('berry') >= 0 || cutId.indexOf('ember') >= 0 || cutId.indexOf('juniper') >= 0) {
      for (let i = 0; i < 10; i++) paint('accent', circlePoly(rng.signed() * (aspect / 2 - 0.25), 0.2 + 0.5 * rng.next(), 0.025, 8, null, 0));
    }
  } else if (arch === 'fern' || arch === 'agave' || arch === 'thorn') {
    aspect = arch === 'thorn' ? 1.1 : 1.3;
    const n = arch === 'agave' ? 9 : 7;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const ang = (t - 0.5) * (arch === 'agave' ? 2.4 : 2.0) + rng.signed() * 0.08;
      const len = (arch === 'agave' ? 0.85 : 0.95) * (0.7 + 0.3 * Math.cos((t - 0.5) * 2));
      if (arch === 'fern') {
        body('main', leafPoly(0, 0, ang, len, 0.2, 10));
        line('dark', [[0, 0], [Math.sin(ang) * len * 0.9, Math.cos(ang) * len * 0.9]], 0.012);
      } else if (arch === 'agave') {
        const ux = Math.sin(ang);
        const uy = Math.cos(ang);
        body('main', [[-0.05 * uy, 0.05 * ux], [ux * len, uy * len], [0.05 * uy, -0.05 * ux]]);
        paint('light', [[0, 0], [ux * len * 0.85, uy * len * 0.85], [0.02 * uy, -0.02 * ux]]);
      } else {
        body('main', limbPoly(0, 0, Math.sin(ang) * len * 0.9, Math.cos(ang) * len * 0.9, 0.06, 0.015));
      }
    }
    if (arch === 'thorn') {
      body('main', starPoly(0, 0.35, 0.42, 0.24, 11, rng, 0.2));
      for (let i = 0; i < 6; i++) paint('accent', circlePoly(rng.signed() * 0.3, 0.2 + rng.next() * 0.4, 0.022, 6, null, 0));
      paint('dark', circlePoly(0, 0.28, 0.2, 12, rng, 0.15));
    }
  } else if (arch === 'tumble') {
    aspect = 1;
    body('main', circlePoly(0, 0.48, 0.47, 22, rng, 0.06));
    paint('dark', circlePoly(0.05, 0.44, 0.3, 16, rng, 0.12));
    for (let i = 0; i < 9; i++) {
      const a0 = rng.next() * Math.PI * 2;
      const a1 = a0 + 1 + rng.next() * 2;
      const r0 = 0.1 + rng.next() * 0.32;
      line('trunkDark', [[Math.cos(a0) * r0, 0.48 + Math.sin(a0) * r0], [Math.cos(a1) * r0 * 0.7, 0.48 + Math.sin(a1) * r0 * 0.7]], 0.012);
    }
  } else if (arch === 'boulder' || arch === 'slab') {
    aspect = arch === 'slab' ? 1.9 : 1.3;
    const half = aspect / 2;
    const n = 8;
    const pts: Pt[] = [[-half, 0], [half, 0]];
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const x = half - 2 * half * t;
      const arc = Math.sin(t * Math.PI);
      const y = arch === 'slab' ? 0.55 + 0.35 * Math.pow(arc, 0.3) : 0.2 + 0.8 * Math.pow(arc, 0.6);
      pts.push([x + rng.signed() * 0.04, Math.min(1, y - rng.next() * 0.1)]);
    }
    body('main', pts);
    paint('dark', [[half * 0.15, 0], [half, 0], [half * 0.85, 0.45], [half * 0.3, 0.65]]);
    paint('light', [[-half * 0.7, 0.45], [-half * 0.2, 0.8], [-half * 0.05, 0.62], [-half * 0.5, 0.35]]);
    line('ink', [[-half * 0.1, 0.55], [half * 0.05, 0.3], [-half * 0.05, 0.12]], 0.012);
    if (arch === 'slab') {
      for (let i = 1; i < 4; i++) line('dark', [[-half * 0.9, i * 0.18], [half * 0.9, i * 0.18 + rng.signed() * 0.02]], 0.012);
    }
    line('accent', [[half * 0.35, 0.1], [half * 0.45, 0.32], [half * 0.3, 0.48]], 0.02);
  } else if (arch === 'spire') {
    aspect = 0.55;
    body('main', [[-0.26, 0], [0.26, 0], [0.2, 0.4], [0.12, 0.75], [0.04, 1], [-0.05, 0.94], [-0.14, 0.7], [-0.21, 0.35]]);
    paint('dark', [[0.05, 0], [0.26, 0], [0.2, 0.4], [0.12, 0.75], [0.04, 1], [0.02, 0.5]]);
    for (let i = 1; i < 4; i++) line('ink', [[-0.2 + i * 0.1, 0.02], [-0.15 + i * 0.07, 0.6 + i * 0.05]], 0.01);
    line('accent', [[-0.1, 0.2], [-0.05, 0.4]], 0.018);
  } else if (arch === 'crystal') {
    aspect = 1.0;
    const shards: Array<[number, number, number, number]> = [[0, 1, 0.14, 0], [-0.24, 0.7, 0.11, -0.35], [0.24, 0.62, 0.11, 0.35], [-0.36, 0.36, 0.08, -0.6], [0.38, 0.34, 0.08, 0.6]];
    for (const s of shards) {
      const ux = Math.sin(s[3]);
      const uy = Math.cos(s[3]);
      const bx = s[0] * 0.5;
      const w = s[2];
      const h = s[1];
      body('main', [[bx - w * uy, w * ux * 0.3], [bx + w * uy, -w * ux * 0.3], [bx + ux * h + w * 0.7 * uy, uy * h * 0.82], [bx + ux * h, uy * h], [bx + ux * h * 0.9 - w * 0.7 * uy, uy * h * 0.8]]);
      paint('light', [[bx - w * 0.4 * uy, 0.02], [bx, 0.02], [bx + ux * h * 0.95, uy * h * 0.95], [bx + ux * h * 0.8 - w * 0.4 * uy, uy * h * 0.8]]);
    }
    body('main', [[-0.42, 0], [0.42, 0], [0.3, 0.12], [-0.3, 0.12]]);
    paint('accent', starPoly(-0.05, 0.8, 0.05, 0.015, 4, null, 0));
  } else if (arch === 'tuft' || arch === 'flowers') {
    aspect = 1.2;
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const ang = (t - 0.5) * 1.5 + rng.signed() * 0.1;
      const len = 0.65 + 0.35 * Math.cos((t - 0.5) * 2.2) * (0.8 + 0.2 * rng.next());
      const x0 = (t - 0.5) * 0.5;
      const ux = Math.sin(ang);
      const uy = Math.cos(ang);
      body(i % 3 === 0 ? 'dark' : 'main', [[x0 - 0.05, 0], [x0 + ux * len, uy * len], [x0 + 0.05, 0]]);
    }
    body('main', [[-0.36, 0], [0.36, 0], [0.25, 0.12], [-0.25, 0.12]]);
    if (arch === 'flowers') {
      for (let i = 0; i < 5; i++) {
        const x = (i / 4 - 0.5) * 0.75 + rng.signed() * 0.04;
        const top = 0.7 + rng.next() * 0.28;
        body('dark', limbPoly(x * 0.5, 0.05, x, top, 0.025, 0.02));
        body('accent', starPoly(x, top, 0.08, 0.045, 5, null, rng.next()));
        paint('light', circlePoly(x, top, 0.025, 8, null, 0));
      }
    }
  } else if (arch.indexOf('flower_') === 0) {
    const variant = arch.slice(7);
    const withFace = !(cut && cut.face === false);
    aspect = variant === 'sunflower' ? 0.7 : 0.78;
    const hy = variant === 'sunflower' ? 0.78 : variant === 'clover' ? 0.62 : 0.7;
    const lean = rng.signed() * 0.05;
    // stem + two leaves
    body('dark', limbPoly(0, 0, lean, hy, 0.045, 0.03));
    body('main', leafPoly(0.01, 0.08, -0.95 + rng.signed() * 0.1, 0.28, 0.12, 8));
    body('main', leafPoly(-0.01, 0.14, 0.9 + rng.signed() * 0.1, 0.24, 0.11, 8));
    const cx = lean;
    if (variant === 'daisy' || variant === 'cosmos' || variant === 'sunflower') {
      const petals = variant === 'sunflower' ? 16 : variant === 'cosmos' ? 8 : 11;
      const plen = variant === 'sunflower' ? 0.17 : variant === 'cosmos' ? 0.2 : 0.18;
      const pwid = variant === 'cosmos' ? 0.15 : variant === 'sunflower' ? 0.07 : 0.08;
      const cr = variant === 'sunflower' ? 0.13 : 0.095;
      for (let i = 0; i < petals; i++) {
        const a = (i / petals) * Math.PI * 2 + rng.next() * 0.1;
        body('accent', leafPoly(cx, hy, a, cr + plen, pwid, 8));
      }
      body('center', circlePoly(cx, hy, cr, 18, null, 0));
      if (variant === 'sunflower') for (let i = 0; i < 8; i++) paint('dark', circlePoly(cx + rng.signed() * cr * 0.6, hy + rng.signed() * cr * 0.6, 0.008, 5, null, 0));
      if (withFace) parts.push(...cuteFace(cx, hy, cr));
    } else if (variant === 'tulip') {
      const w = 0.19;
      const cup: Pt[] = [[cx - w * 0.8, hy - 0.1], [cx + w * 0.8, hy - 0.1], [cx + w, hy + 0.05], [cx + w * 0.85, hy + 0.17], [cx + w * 0.45, hy + 0.09], [cx, hy + 0.2], [cx - w * 0.45, hy + 0.09], [cx - w * 0.85, hy + 0.17], [cx - w, hy + 0.05]];
      body('accent', applySilhouette(cup, 'soft', 0.4, 'tulip'));
      paint('light', [[cx - w * 0.5, hy - 0.06], [cx - w * 0.2, hy - 0.07], [cx - w * 0.35, hy + 0.08]]);
      if (withFace) parts.push(...cuteFace(cx, hy, 0.1));
    } else if (variant === 'bell') {
      parts.length = 0;
      aspect = 0.85;
      body('dark', limbPoly(-0.05, 0, 0.02, 0.75, 0.04, 0.03));
      body('dark', limbPoly(0.02, 0.75, 0.25, 0.62, 0.03, 0.02));
      body('main', leafPoly(0, 0.05, -0.8, 0.3, 0.12, 8));
      for (let i = 0; i < 3; i++) {
        const bx = 0.02 + i * 0.11;
        const by = 0.72 - i * 0.07;
        const bell: Pt[] = [[bx - 0.03, by], [bx + 0.03, by], [bx + 0.07, by - 0.1], [bx + 0.1, by - 0.16], [bx + 0.05, by - 0.14], [bx, by - 0.17], [bx - 0.05, by - 0.14], [bx - 0.1, by - 0.16], [bx - 0.07, by - 0.1]];
        body('accent', bell);
        if (withFace) {
          paint('ink', circlePoly(bx - 0.025, by - 0.09, 0.011, 6, null, 0));
          paint('ink', circlePoly(bx + 0.025, by - 0.09, 0.011, 6, null, 0));
          paint('blush', circlePoly(bx - 0.045, by - 0.115, 0.012, 6, null, 0));
          paint('blush', circlePoly(bx + 0.045, by - 0.115, 0.012, 6, null, 0));
        }
      }
    } else if (variant === 'puff') {
      body('white', starPoly(cx, hy, 0.2, 0.15, 22, rng, 0));
      paint('center', circlePoly(cx, hy, 0.12, 14, null, 0));
      for (let i = 0; i < 7; i++) {
        const a = rng.next() * Math.PI * 2;
        line('light', [[cx + Math.cos(a) * 0.05, hy + Math.sin(a) * 0.05], [cx + Math.cos(a) * 0.17, hy + Math.sin(a) * 0.17]], 0.008);
      }
      if (withFace) parts.push(...cuteFace(cx, hy, 0.1));
    } else {
      // clover: three heart leaves and a pink pompom
      for (let i = 0; i < 3; i++) {
        const a = -0.9 + i * 0.9;
        const lx = Math.sin(a) * 0.16;
        const ly = 0.28 + Math.cos(a) * 0.1;
        body('main', circlePoly(lx - 0.04, ly, 0.07, 12, null, 0));
        body('main', circlePoly(lx + 0.04, ly, 0.07, 12, null, 0));
        paint('light', circlePoly(lx, ly + 0.01, 0.025, 6, null, 0));
      }
      body('accent', starPoly(cx, hy, 0.14, 0.11, 14, rng, 0));
      paint('center', circlePoly(cx, hy, 0.09, 12, null, 0));
      if (withFace) parts.push(...cuteFace(cx, hy, 0.085));
    }
  } else if (arch === 'grassblock') {
    // a long, tall block of grass: solid base slab with a plateau of blades on top
    aspect = 2.6;
    const half = aspect / 2 - 0.06;
    // slab with a gently wavy top; blades start well below it and overlap, so the slab's top
    // edge is always buried under blades (no notches for overlays / ink to catch on)
    const slab: Pt[] = [[-half, 0], [half, 0]];
    for (let i = 10; i >= 0; i--) slab.push([-half + (2 * half * i) / 10, 0.46 + 0.04 * Math.sin(i * 1.7)]);
    body('main', slab);
    const blades = 46;
    for (let i = 0; i < blades; i++) {
      const t = i / (blades - 1);
      const bx = -half + 2 * half * t + rng.signed() * 0.015;
      const edge = Math.min(t, 1 - t) * 2;
      const plateau = 0.55 + 0.45 * Math.min(1, edge * 3.2);
      const top = (0.72 + 0.28 * plateau) * (0.9 + 0.1 * rng.next());
      const lean = rng.signed() * 0.06 + (t - 0.5) * 0.08;
      const w = 0.065 + 0.03 * rng.next();
      body(i % 4 === 0 ? 'dark' : i % 3 === 0 ? 'light' : 'main', [[bx - w, 0.15], [bx + lean, top], [bx + w, 0.15]]);
    }
    for (let i = 0; i < 14; i++) {
      const bx = -half + 0.1 + rng.next() * (2 * half - 0.2);
      line('dark', [[bx, 0.05], [bx + rng.signed() * 0.03, 0.35 + rng.next() * 0.2]], 0.01);
    }
    paint('dark', [[-half, 0], [half, 0], [half, 0.07], [-half, 0.07]]);
  } else {
    // rosette
    aspect = 1.5;
    const n = 9;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const ang = (t - 0.5) * 2.6;
      body(i % 2 === 0 ? 'main' : 'dark', leafPoly((t - 0.5) * 0.3, 0, ang, 0.75 + 0.25 * Math.cos((t - 0.5) * 2), 0.28, 8));
    }
    paint('light', circlePoly(0, 0.2, 0.1, 10, rng, 0.1));
  }

  // Keep everything on the card: nothing below the base, nothing above the top (scaled down to
  // fit), width grown to fit the design.
  let maxY = 0;
  for (const part of parts) for (const pt of part.poly || part.line || []) maxY = Math.max(maxY, pt[1]);
  const fit = maxY > 1 ? 1 / maxY : 1;
  let maxAbsX = 0;
  for (const part of parts) {
    for (const pt of part.poly || part.line || []) {
      pt[0] *= fit;
      pt[1] = Math.max(0, pt[1] * fit);
      maxAbsX = Math.max(maxAbsX, Math.abs(pt[0]));
    }
    if (part.width) part.width *= fit;
  }
  aspect = Math.max(aspect, maxAbsX * 2 + 0.02);
  // One winding for every polygon: with the non-zero fill rule, opposite windings would cancel
  // where parts overlap and punch holes into the die-cut silhouette.
  for (const part of parts) {
    if (!part.poly || part.poly.length < 3) continue;
    let area = 0;
    for (let i = 0; i < part.poly.length; i++) {
      const a = part.poly[i] as Pt;
      const b = part.poly[(i + 1) % part.poly.length] as Pt;
      area += a[0] * b[1] - b[0] * a[1];
    }
    if (area < 0) part.poly.reverse();
  }
  return { archetype: arch, aspect, parts };
}

/**
 * Applies the epoch's silhouette treatment to a die-cut polygon (paint is untouched):
 *  - rough:    scissor-cut zig-zags along every edge (amount = cut depth);
 *  - soft:     Chaikin-rounded corners (amount = rounding passes);
 *  - quantize: vertices snapped to a coarse grid — chunky, stepped, "low-fi" cuts.
 * `size` is the polygon's reference size (card height = 1). Deterministic per `seed`.
 */
export function applySilhouette(poly: Pt[], mode: string, amount: number, seed: string): Pt[] {
  const a = Math.max(0, Math.min(1, Number(amount) || 0));
  if (!poly || poly.length < 3 || a <= 0 || mode === 'none') return poly;
  if (mode === 'rough') {
    const rng = createRng('rough|' + seed);
    const out: Pt[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p0 = poly[i] as Pt;
      const p1 = poly[(i + 1) % poly.length] as Pt;
      out.push(p0);
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const steps = Math.max(1, Math.min(8, Math.floor(len / 0.06)));
      const nx = -(p1[1] - p0[1]) / (len || 1);
      const ny = (p1[0] - p0[0]) / (len || 1);
      for (let k = 1; k < steps; k++) {
        const t = k / steps;
        const d = (k % 2 === 0 ? 1 : -1) * a * 0.018 * (0.5 + rng.next());
        out.push([p0[0] + (p1[0] - p0[0]) * t + nx * d, p0[1] + (p1[1] - p0[1]) * t + ny * d]);
      }
    }
    return out;
  }
  if (mode === 'soft') {
    let pts = poly;
    const passes = a > 0.66 ? 3 : a > 0.33 ? 2 : 1;
    for (let pass = 0; pass < passes; pass++) {
      const next: Pt[] = [];
      for (let i = 0; i < pts.length; i++) {
        const p0 = pts[i] as Pt;
        const p1 = pts[(i + 1) % pts.length] as Pt;
        next.push([p0[0] * 0.75 + p1[0] * 0.25, p0[1] * 0.75 + p1[1] * 0.25]);
        next.push([p0[0] * 0.25 + p1[0] * 0.75, p0[1] * 0.25 + p1[1] * 0.75]);
      }
      pts = next;
    }
    return pts;
  }
  if (mode === 'quantize') {
    const grid = 0.012 + a * 0.06;
    const out: Pt[] = [];
    for (const p of poly) {
      const q: Pt = [Math.round(p[0] / grid) * grid, Math.round(p[1] / grid) * grid];
      const last = out[out.length - 1];
      if (!last || last[0] !== q[0] || last[1] !== q[1]) out.push(q);
    }
    return out.length >= 3 ? out : poly;
  }
  return poly;
}

/** Axis-aligned bounds of every body polygon in a design. */
export function designBounds(design: CardDesign): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const part of design.parts) {
    const pts = part.poly || part.line || [];
    for (const p of pts) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  return { minX, maxX, minY, maxY };
}

export const CARDBOARD_SHAPE_FUNCTIONS = [
  cutoutArchetype, cutoutPalette, circlePoly, limbPoly, leafPoly, starPoly, cuteFace, buildCardDesign, applySilhouette, designBounds,
] as const;

export function cardboardShapesSource(): string {
  return CARDBOARD_SHAPE_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
