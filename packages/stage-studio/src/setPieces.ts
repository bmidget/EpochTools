import { attachedStairs, cliffOutline, cliffTopProfile, createRng, villageLayout } from './stageEngine.ts';

/**
 * Cardboard set pieces for the Stage Studio preview: mini / tall cliffs with coverings,
 * cardboard-brick stairs, houses, villages, castles and castle walls.
 *
 * Everything is built from *extrusions* — a 2D profile (a cliff's jagged top, a house gable, a
 * crenellated wall, a staircase) pushed through depth — plus a few free panels (roofs, pyramid
 * tower caps, flags). Faces are plain world-space polygons with an outward normal, a material,
 * world-space pattern lines (strata, brick courses, shingles…) and decals (doors, windows, grass
 * lips). The renderer projects them, culls back faces, lights them and paints them like card.
 *
 * Shipped to the browser alongside stageEngine (same rules: plain functions, no module state).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;
type V3 = [number, number, number];
type P2 = [number, number];

export interface SetDecal {
  pts: V3[];
  mat: string;
  color?: string;
  lines?: V3[][];
}

export interface SetFace {
  pts: V3[];
  /** Outward unit normal. */
  n: V3;
  mat: string;
  /** Explicit base colour (overrides the material colour). */
  color?: string;
  /** Pattern polylines, drawn clipped to the face. */
  lines?: V3[][];
  decals?: SetDecal[];
  /** Free panels (roofs, flags) are visible from both sides. */
  twoSided?: boolean;
  /** Per-panel print variation: > 0 lighter, < 0 darker (fraction). */
  tone?: number;
  /** Part of a covering sheet (top + creased flaps): coloured like a top surface. */
  sheet?: boolean;
  /** A fold line along this face (drawn as a light ridge where the cardboard is creased). */
  crease?: V3[];
}

export interface SetPart {
  id: string;
  pieceId: string;
  faces: SetFace[];
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y1: number;
}

export interface SetGeometry {
  parts: SetPart[];
}

/** Signed area of a 2D polygon (positive = counter-clockwise). */
export function polygonArea(pts: P2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as P2;
    const q = pts[(i + 1) % pts.length] as P2;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Local (U, V) basis of a face plane: U horizontal, V "up" within the plane. */
export function faceBasis(n: V3): { U: V3; V: V3 } {
  if (Math.abs(n[1]) > 0.9) return { U: [1, 0, 0], V: [0, 0, 1] };
  // U = n × up, V = U × n
  let U: V3 = [n[1] * 0 - n[2] * 1, n[2] * 0 - n[0] * 0, n[0] * 1 - n[1] * 0];
  const l = Math.hypot(U[0], U[1], U[2]) || 1;
  U = [U[0] / l, U[1] / l, U[2] / l];
  const V: V3 = [U[1] * n[2] - U[2] * n[1], U[2] * n[0] - U[0] * n[2], U[0] * n[1] - U[1] * n[0]];
  return { U, V };
}

/**
 * Pattern polylines for a face, in world space (the renderer clips them to the face):
 * strata, brick, stone, shingle, siding, planks.
 */
export function patternLines(kind: string, pts: V3[], n: V3, seed: string): V3[][] {
  const out: V3[][] = [];
  if (!pts.length || !kind) return out;
  const b = faceBasis(n);
  const o = pts[0] as V3;
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of pts) {
    const d: V3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const u = d[0] * b.U[0] + d[1] * b.U[1] + d[2] * b.U[2];
    const v = d[0] * b.V[0] + d[1] * b.V[1] + d[2] * b.V[2];
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const area = (u1 - u0) * (v1 - v0);
  if (!(area > (kind === 'stone' ? 0.5 : 0.04))) return out;
  function at(u: number, v: number): V3 {
    return [o[0] + b.U[0] * u + b.V[0] * v, o[1] + b.U[1] * u + b.V[1] * v, o[2] + b.U[2] * u + b.V[2] * v];
  }
  const rng = createRng('pattern|' + kind + '|' + seed);
  // Bricks / stone courses are laid from the face's bottom (v0); absolute height keeps courses
  // aligned between neighbouring faces of the same piece.
  if (kind === 'brick' || kind === 'stone') {
    const ch = kind === 'brick' ? 0.2 : 0.55;
    const cw = kind === 'brick' ? 0.42 : 0.95;
    const vStart = Math.ceil((v0 + 1e-6) / ch) * ch;
    let course = Math.round(vStart / ch);
    for (let v = vStart; v < v1 - 1e-6 && out.length < 400; v += ch, course++) out.push([at(u0, v), at(u1, v)]);
    course = Math.floor(v0 / ch);
    for (let v = Math.floor(v0 / ch) * ch; v < v1 && out.length < 600; v += ch, course++) {
      const off = course % 2 === 0 ? 0 : cw / 2;
      for (let u = Math.floor((u0 - off) / cw) * cw + off; u < u1; u += cw) {
        if (u <= u0) continue;
        out.push([at(u, Math.max(v, v0)), at(u, Math.min(v + ch, v1))]);
      }
    }
    return out;
  }
  if (kind === 'strata') {
    let v = v0 + 0.25 + rng.next() * 0.3;
    while (v < v1 - 0.1 && out.length < 60) {
      const line: V3[] = [];
      const steps = Math.max(2, Math.ceil((u1 - u0) / 0.6));
      for (let i = 0; i <= steps; i++) line.push(at(u0 + ((u1 - u0) * i) / steps, v + rng.signed() * 0.05));
      out.push(line);
      v += 0.3 + rng.next() * 0.45;
    }
    for (let k = 0; k < Math.min(6, Math.ceil(area / 3)); k++) {
      const cu = u0 + rng.next() * (u1 - u0);
      const cv = v0 + rng.next() * (v1 - v0);
      out.push([at(cu, cv), at(cu + rng.signed() * 0.15, cv - 0.2), at(cu + rng.signed() * 0.2, cv - 0.4)]);
    }
    return out;
  }
  if (kind === 'shingle') {
    let row = 0;
    for (let v = v0 + 0.2; v < v1 && out.length < 300; v += 0.2, row++) {
      out.push([at(u0, v), at(u1, v)]);
      for (let u = u0 + (row % 2 ? 0.15 : 0); u < u1; u += 0.3) out.push([at(u, v - 0.2), at(u, v)]);
    }
    return out;
  }
  if (kind === 'tufts') {
    // little printed grass ticks / speckles scattered over a covering sheet
    const n = Math.min(140, Math.round(area * 9));
    for (let i = 0; i < n; i++) {
      const u = u0 + rng.next() * (u1 - u0);
      const v = v0 + rng.next() * (v1 - v0);
      const s = 0.05 + 0.05 * rng.next();
      out.push([at(u - s * 0.6, v), at(u, v + s), at(u + s * 0.6, v)]);
    }
    return out;
  }
  if (kind === 'siding') {
    for (let v = v0 + 0.22; v < v1 && out.length < 100; v += 0.22) out.push([at(u0, v), at(u1, v)]);
    return out;
  }
  if (kind === 'planks') {
    for (let u = u0 + 0.12; u < u1 && out.length < 60; u += 0.12) out.push([at(u, v0), at(u, v1)]);
    return out;
  }
  return out;
}

/**
 * Extrudes a 2D profile (u, y) along an axis.
 *  axis 'z': u is world x, the profile is pushed from z = a0 to z = a1 (caps face ∓z);
 *  axis 'x': u is world z, pushed from x = a0 to x = a1 (caps face ∓x).
 * Side faces are classified by their normal: up → mats.top, steep → mats.side, else mats.slope
 * (omitted when mats.slope is null). Bottom faces are never visible and are skipped.
 */
export function extrudeProfile(profile: P2[], axis: string, a0: number, a1: number, mats: Loose): SetFace[] {
  let prof = profile.filter((p, i) => {
    const q = profile[(i + 1) % profile.length] as P2;
    return Math.abs(p[0] - q[0]) > 1e-9 || Math.abs(p[1] - q[1]) > 1e-9;
  });
  if (prof.length < 3) return [];
  if (polygonArea(prof) < 0) prof = prof.slice().reverse();
  function w(u: number, y: number, a: number): V3 {
    return axis === 'x' ? [a, y, u] : [u, y, a];
  }
  function nrm(nu: number, ny: number): V3 {
    return axis === 'x' ? [0, ny, nu] : [nu, ny, 0];
  }
  const capN0: V3 = axis === 'x' ? [-1, 0, 0] : [0, 0, -1];
  const capN1: V3 = axis === 'x' ? [1, 0, 0] : [0, 0, 1];
  const faces: SetFace[] = [];
  faces.push({ pts: prof.map((p) => w(p[0], p[1], a0)), n: capN0, mat: mats.front || mats.side, color: mats.color });
  faces.push({ pts: prof.map((p) => w(p[0], p[1], a1)), n: capN1, mat: mats.back || mats.front || mats.side, color: mats.color });
  for (let i = 0; i < prof.length; i++) {
    const p = prof[i] as P2;
    const q = prof[(i + 1) % prof.length] as P2;
    const du = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(du, dy);
    if (len < 1e-9) continue;
    const nu = dy / len;
    const ny = -du / len;
    if (ny < -0.9) continue; // bottom
    let mat = mats.side;
    if (ny > 0.9) mat = mats.top || mats.side;
    else if (ny > 0.3) {
      if (mats.slope === null) continue;
      mat = mats.slope || mats.top || mats.side;
    }
    faces.push({ pts: [w(p[0], p[1], a0), w(q[0], q[1], a0), w(q[0], q[1], a1), w(p[0], p[1], a1)], n: nrm(nu, ny), mat, color: mat === mats.side ? mats.color : mats.topColor || mats.color });
  }
  return faces;
}

/** Square-based pyramid (tower roof) with its apex `h` above the base centre. */
export function pyramidFaces(cx: number, cz: number, y: number, half: number, h: number, mat: string, color: string): SetFace[] {
  const apex: V3 = [cx, y + h, cz];
  const c: V3[] = [[cx - half, y, cz - half], [cx + half, y, cz - half], [cx + half, y, cz + half], [cx - half, y, cz + half]];
  const faces: SetFace[] = [];
  for (let i = 0; i < 4; i++) {
    const a = c[i] as V3;
    const b = c[(i + 1) % 4] as V3;
    const mid: V3 = [(a[0] + b[0]) / 2 - cx, 0, (a[2] + b[2]) / 2 - cz];
    const ml = Math.hypot(mid[0], mid[2]) || 1;
    const slope = half / Math.hypot(half, h);
    const horiz = h / Math.hypot(half, h);
    const n: V3 = [(mid[0] / ml) * horiz, slope, (mid[2] / ml) * horiz];
    faces.push({ pts: [a, b, apex], n, mat, color, lines: patternLines('shingle', [a, b, apex], n, 'pyr' + i) });
  }
  return faces;
}

/** Crenellated wall profile from u0 to u1: height H plus merlons of height mh. */
export function crenelProfile(u0: number, u1: number, H: number, mw: number, mh: number): P2[] {
  const len = Math.max(0.1, u1 - u0);
  const n = Math.max(1, Math.floor(len / (2 * mw)));
  const st = len / (2 * n + 1);
  const pts: P2[] = [[u0, 0], [u1, 0]];
  let cur = u1;
  for (let i = 0; i <= 2 * n; i++) {
    const y = i % 2 === 0 ? H + mh : H;
    pts.push([cur, y]);
    cur -= st;
    pts.push([Math.max(u0, cur), y]);
  }
  return pts;
}

/** Bounds of a list of faces. */
export function faceBounds(faces: SetFace[]): { x0: number; x1: number; z0: number; z1: number; y1: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  let y1 = 0;
  for (const f of faces) {
    for (const p of f.pts) {
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
      z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
      y1 = Math.max(y1, p[1]);
    }
  }
  return { x0, x1, z0, z1, y1 };
}

/** Adds world-space pattern lines to every face whose material has a pattern. */
export function decorateFaces(faces: SetFace[], patterns: Loose, seed: string): SetFace[] {
  faces.forEach((f, i) => {
    const kind = patterns[f.mat];
    if (kind && !f.lines) f.lines = patternLines(kind, f.pts, f.n, seed + '|' + i);
  });
  return faces;
}

/** A rectangle decal in the plane of a face: centre (u, v) in that face's U/V basis from `origin`. */
export function planeRect(origin: V3, n: V3, cu: number, cv: number, w: number, h: number): V3[] {
  const b = faceBasis(n);
  const pts: V3[] = [];
  const corners: P2[] = [[cu - w / 2, cv - h / 2], [cu + w / 2, cv - h / 2], [cu + w / 2, cv + h / 2], [cu - w / 2, cv + h / 2]];
  for (const c of corners) pts.push([origin[0] + b.U[0] * c[0] + b.V[0] * c[1], origin[1] + b.U[1] * c[0] + b.V[1] * c[1], origin[2] + b.U[2] * c[0] + b.V[2] * c[1]]);
  return pts;
}

export function buildCliff(piece: Loose): SetPart[] {
  const W = Math.max(0.2, Number(piece.width) || 1);
  const D = Math.max(0.2, Number(piece.depth) || 1);
  const H = Math.max(0.1, Number(piece.height) || 1);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const top = cliffTopProfile(piece);
  const covering = piece.covering || 'grass';
  const covered = covering !== 'none';
  const profile: P2[] = [[x - W / 2, 0], [x + W / 2, 0]].concat(top.slice().reverse()) as P2[];
  const z0 = z - D / 2;
  const faces = extrudeProfile(profile, 'z', z0, z + D / 2, { front: 'cliff', side: 'cliff', top: covered ? 'cover' : 'cliffTop', slope: covered ? 'cover' : 'cliffTop' });
  decorateFaces(faces, { cliff: 'strata' }, String(piece.seed || piece.id));
  if (covered) {
    // Covering lip: a scalloped band hanging over the front edge (and the exposed ends).
    const rng = createRng('lip|' + String(piece.seed || piece.id));
    const lip = Math.min(0.28, H * 0.22);
    const front = faces[0] as SetFace;
    const lipPts: V3[] = top.map((p) => [p[0], p[1], z0] as V3);
    const back = top.slice().reverse();
    for (let i = 0; i < back.length; i++) {
      const p = back[i] as P2;
      lipPts.push([p[0], p[1] - lip * (0.75 + 0.35 * rng.next()), z0]);
      const q = back[i + 1];
      if (q) lipPts.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 - lip * (1.1 + 0.6 * rng.next()), z0]);
    }
    front.decals = [{ pts: lipPts, mat: 'cover' }];
    for (const f of faces) {
      if (f === front || f.mat !== 'cliff' || Math.abs(f.n[1]) > 0.3 || f.n[2] > 0.5) continue;
      const ys = f.pts.map((p) => p[1]);
      const yTop = Math.max(...ys);
      const band: V3[] = f.pts.filter((p) => p[1] > yTop - 1e-6).map((p) => [p[0], p[1], p[2]] as V3);
      if (band.length < 2) continue;
      const a = band[0] as V3;
      const b2 = band[band.length - 1] as V3;
      f.decals = [{ pts: [a, b2, [b2[0], b2[1] - lip, b2[2]], [(a[0] + b2[0]) / 2, (a[1] + b2[1]) / 2 - lip * 1.4, (a[2] + b2[2]) / 2], [a[0], a[1] - lip, a[2]]], mat: 'cover' }];
    }
    if (piece.type === 'tallCliff') {
      // a couple of covered ledges across the face
      const ledges = Math.max(1, Math.floor(H / 3));
      for (let k = 1; k <= ledges; k++) {
        const y = (H * k) / (ledges + 1) * (0.9 + 0.2 * rng.next());
        const lx0 = x - W / 2 + W * (0.1 + 0.3 * rng.next());
        const lx1 = lx0 + W * (0.2 + 0.25 * rng.next());
        (front.decals as SetDecal[]).push({ pts: [[lx0, y, z0], [lx1, y, z0], [lx1 - 0.1, y - lip * 0.8, z0], [(lx0 + lx1) / 2, y - lip * 1.3, z0], [lx0 + 0.1, y - lip * 0.8, z0]], mat: 'cover' });
      }
    }
  }
  const b = faceBounds(faces);
  const parts: SetPart[] = [{ id: String(piece.id), pieceId: String(piece.id), faces, ...b }];
  const stairs = attachedStairs(piece);
  if (stairs) for (const p of buildStairs(stairs)) parts.push(Object.assign(p, { pieceId: String(piece.id) }));
  return parts;
}

/**
 * Mini cliff, built like a papercraft kit:
 *  - walls: one slotted cardboard panel per outline segment (see cliffOutline — not a box);
 *    panels run a little past each corner like overlapping tabs and are notched where they
 *    interlock (one slot from the top, the neighbour's from the bottom); each panel is printed
 *    with its own strata and a slightly different shade, so the seams read;
 *  - covering: one flat sheet laid on top, creased down along every edge into a short flap
 *    that folds over the top of the walls (with a die-cut scalloped hem).
 */
export function buildMiniCliff(piece: Loose): SetPart[] {
  const H = Math.max(0.1, Number(piece.height) || 1);
  const outline = cliffOutline(piece);
  const n = outline.length;
  const id = String(piece.id);
  const seed = String(piece.seed || piece.id);
  const rng = createRng('minicliff|' + seed);
  const covering = piece.covering || 'grass';
  const covered = covering !== 'none';
  const faces: SetFace[] = [];
  const normals: P2[] = [];
  for (let i = 0; i < n; i++) {
    const a = outline[i] as P2;
    const b = outline[(i + 1) % n] as P2;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    normals.push([(b[1] - a[1]) / len, -(b[0] - a[0]) / len]);
  }
  // walls: slotted panels
  for (let i = 0; i < n; i++) {
    const a = outline[i] as P2;
    const b = outline[(i + 1) % n] as P2;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const dx = (b[0] - a[0]) / len;
    const dz = (b[1] - a[1]) / len;
    const nn = normals[i] as P2;
    const ext = Math.min(0.07, len * 0.15);
    const top = H - 0.01;
    const A: P2 = [a[0] - dx * ext, a[1] - dz * ext];
    const B: P2 = [b[0] + dx * ext, b[1] + dz * ext];
    const pts: V3[] = [[A[0], 0, A[1]], [B[0], 0, B[1]], [B[0], top, B[1]], [A[0], top, A[1]]];
    const normal: V3 = [nn[0], 0, nn[1]];
    const face: SetFace = { pts, n: normal, mat: 'cliff', tone: rng.signed() * 0.1, lines: patternLines('strata', pts, normal, seed + '|panel' + i) };
    // interlocking slots near both ends: from the bottom at the start, from the top at the end
    const slotW = 0.028;
    const at = (u: number, y: number): V3 => [A[0] + dx * u, y, A[1] + dz * u];
    const u1 = ext + 0.05;
    const u2 = len + ext - 0.05;
    face.decals = [
      { pts: [at(u1 - slotW / 2, 0), at(u1 + slotW / 2, 0), at(u1 + slotW / 2, top * 0.45), at(u1 - slotW / 2, top * 0.45)], mat: 'slot' },
      { pts: [at(u2 - slotW / 2, top * 0.55), at(u2 + slotW / 2, top * 0.55), at(u2 + slotW / 2, top), at(u2 - slotW / 2, top)], mat: 'slot' },
    ];
    faces.push(face);
  }
  if (!covered) {
    faces.push({ pts: outline.map((p) => [p[0], H, p[1]] as V3), n: [0, 1, 0], mat: 'cliffTop' });
  } else {
    // the sheet overhangs the walls a little: offset the outline along the mitred vertex normals
    const over = 0.06;
    const sheet: P2[] = outline.map((p, i) => {
      const n0 = normals[(i - 1 + n) % n] as P2;
      const n1 = normals[i] as P2;
      let mx = n0[0] + n1[0];
      let mz = n0[1] + n1[1];
      const ml = Math.hypot(mx, mz) || 1;
      mx /= ml; mz /= ml;
      const cos = Math.max(0.5, mx * n1[0] + mz * n1[1]);
      return [p[0] + (mx * over) / cos, p[1] + (mz * over) / cos];
    });
    const y = H + 0.012;
    const topPts: V3[] = sheet.map((p) => [p[0], y, p[1]] as V3);
    faces.push({ pts: topPts, n: [0, 1, 0], mat: 'cover', sheet: true, lines: patternLines('tufts', topPts, [0, 1, 0], seed + '|sheet') });
    // creased flaps folding down over the walls, with a scalloped hem
    const flap = Math.min(0.24, H * 0.26);
    const outK = 0.38; // how far the flap kicks outwards per unit of drop
    for (let i = 0; i < n; i++) {
      const a = sheet[i] as P2;
      const b = sheet[(i + 1) % n] as P2;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      const nn = normals[i] as P2;
      const down: V3 = [nn[0] * outK * flap, -flap, nn[1] * outK * flap];
      const pa: V3 = [a[0], y, a[1]];
      const pb: V3 = [b[0], y, b[1]];
      const hem: V3[] = [];
      const k = Math.max(2, Math.round(len / 0.3));
      for (let j = k; j >= 0; j--) {
        const t = j / k;
        const depth = j % 2 === 0 ? 1 : 0.72 + 0.12 * rng.next();
        hem.push([pa[0] + (pb[0] - pa[0]) * t + down[0] * depth, pa[1] + down[1] * depth, pa[2] + (pb[2] - pa[2]) * t + down[2] * depth]);
      }
      // normal ⟂ edge and ⟂ the fold direction, pointing outwards / up
      const ex = pb[0] - pa[0];
      const ez = pb[2] - pa[2];
      // n = edge × down, flipped to face outwards
      let fn: V3 = [-ez * down[1], ez * down[0] - ex * down[2], ex * down[1]];
      if (fn[0] * nn[0] + fn[2] * nn[1] < 0) fn = [-fn[0], -fn[1], -fn[2]];
      const fl = Math.hypot(fn[0], fn[1], fn[2]) || 1;
      faces.push({ pts: [pa, pb].concat(hem), n: [fn[0] / fl, fn[1] / fl, fn[2] / fl], mat: 'cover', sheet: true, tone: -0.09, crease: [pa, pb] });
    }
  }
  const parts: SetPart[] = [{ id, pieceId: id, faces, ...faceBounds(faces) }];
  const stairs = attachedStairs(piece);
  if (stairs) for (const p of buildStairs(stairs)) parts.push(Object.assign(p, { pieceId: id }));
  return parts;
}

export function buildStairs(piece: Loose): SetPart[] {
  const across = Math.max(0.2, Number(piece.width) || 1);
  const run = Math.max(0.2, Number(piece.depth) || 1);
  const H = Math.max(0.1, Number(piece.height) || 1);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const n = Math.max(2, Math.round(H / 0.28));
  const facing = piece.facing || 'back';
  // staircase profile in (along, y): bottom edge, up the tall end, then down the steps
  const prof: P2[] = [[0, 0], [run, 0], [run, H]];
  for (let i = n - 1; i >= 0; i--) {
    const a0 = (run * i) / n;
    const h = (H * (i + 1)) / n;
    prof.push([a0, h]);
    if (i > 0) prof.push([a0, (H * i) / n]);
  }
  let mapped: P2[];
  let faces: SetFace[];
  const mats = { front: 'brick', side: 'brick', top: 'brickTop', slope: 'brickTop', color: piece.color };
  if (facing === 'back') {
    const zs = z - run / 2;
    mapped = prof.map((p) => [zs + p[0], p[1]] as P2);
    faces = extrudeProfile(mapped, 'x', x - across / 2, x + across / 2, mats);
  } else if (facing === 'right') {
    const xs = x - run / 2;
    mapped = prof.map((p) => [xs + p[0], p[1]] as P2);
    faces = extrudeProfile(mapped, 'z', z - across / 2, z + across / 2, mats);
  } else {
    const xe = x + run / 2;
    mapped = prof.map((p) => [xe - p[0], p[1]] as P2);
    faces = extrudeProfile(mapped, 'z', z - across / 2, z + across / 2, mats);
  }
  decorateFaces(faces, { brick: 'brick' }, String(piece.seed || piece.id));
  // a few odd bricks in another shade make it read as individual cardboard bricks
  const rng = createRng('bricks|' + String(piece.id));
  for (const f of faces) {
    if (f.mat !== 'brick' || !f.lines || f.lines.length < 3) continue;
    const o = f.pts[0] as V3;
    const b = faceBasis(f.n);
    let umin = Infinity;
    let umax = -Infinity;
    let vmin = Infinity;
    let vmax = -Infinity;
    for (const p of f.pts) {
      const d: V3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
      const u = d[0] * b.U[0] + d[1] * b.U[1] + d[2] * b.U[2];
      const v = d[0] * b.V[0] + d[1] * b.V[1] + d[2] * b.V[2];
      umin = Math.min(umin, u); umax = Math.max(umax, u); vmin = Math.min(vmin, v); vmax = Math.max(vmax, v);
    }
    const decals: SetDecal[] = [];
    const count = Math.min(12, Math.round(((umax - umin) * (vmax - vmin)) / 0.25));
    for (let k = 0; k < count; k++) {
      const row = Math.floor(rng.next() * Math.max(1, (vmax - vmin) / 0.2));
      const v = Math.floor(vmin / 0.2) * 0.2 + (row + 0.5) * 0.2;
      const off = Math.round((o[1] + v) / 0.2) % 2 === 0 ? 0 : 0.21;
      const u = Math.floor((umin + rng.next() * (umax - umin) - off) / 0.42) * 0.42 + off + 0.21;
      decals.push({ pts: planeRect(o, f.n, u, v, 0.4, 0.18), mat: rng.next() < 0.5 ? 'brickLight' : 'brickDark' });
    }
    f.decals = decals;
  }
  const b = faceBounds(faces);
  return [{ id: String(piece.id), pieceId: String(piece.id), faces, ...b }];
}

export function buildHouse(piece: Loose): SetPart[] {
  const W = Math.max(0.4, Number(piece.width) || 2);
  const D = Math.max(0.4, Number(piece.depth) || 2);
  const H = Math.max(0.3, Number(piece.height) || 1.6);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const rng = createRng('house|' + String(piece.seed || piece.id));
  const walls = ['#f3e3c3', '#f6d5d5', '#d7e8f3', '#dcefd6', '#efe1f6', '#fbe7b5'];
  const roofs = ['#c8553d', '#4f7cac', '#8a5a44', '#5b8c5a', '#a05195', '#d08a2e'];
  const wall = piece.color || walls[Math.floor(rng.next() * walls.length)];
  const roof = piece.accent || roofs[Math.floor(rng.next() * roofs.length)];
  const R = typeof piece.roofHeight === 'number' && piece.roofHeight > 0 ? piece.roofHeight : Math.min(W * 0.48, H * 0.9);
  const z0 = z - D / 2;
  const z1 = z + D / 2;
  const gable: P2[] = [[x - W / 2, 0], [x + W / 2, 0], [x + W / 2, H], [x, H + R], [x - W / 2, H]];
  const faces = extrudeProfile(gable, 'z', z0, z1, { front: 'wall', side: 'wall', slope: null, color: wall });
  decorateFaces(faces, { wall: 'siding' }, String(piece.id));
  // roof panels with overhang
  const o = 0.16;
  const slopeLen = Math.hypot(W / 2, R);
  const ex = (o * (W / 2)) / slopeLen;
  const ey = (o * R) / slopeLen;
  const lift = 0.03;
  const left: V3[] = [[x - W / 2 - ex, H - ey + lift, z0 - o], [x, H + R + lift, z0 - o], [x, H + R + lift, z1 + o], [x - W / 2 - ex, H - ey + lift, z1 + o]];
  const right: V3[] = [[x, H + R + lift, z0 - o], [x + W / 2 + ex, H - ey + lift, z0 - o], [x + W / 2 + ex, H - ey + lift, z1 + o], [x, H + R + lift, z1 + o]];
  const nl: V3 = [-R / slopeLen, (W / 2) / slopeLen, 0];
  const nr: V3 = [R / slopeLen, (W / 2) / slopeLen, 0];
  faces.push({ pts: left, n: nl, mat: 'roof', color: roof, twoSided: true, lines: patternLines('shingle', left, nl, String(piece.id) + 'L') });
  faces.push({ pts: right, n: nr, mat: 'roof', color: roof, twoSided: true, lines: patternLines('shingle', right, nr, String(piece.id) + 'R') });
  // front decals: door, windows, gable window
  const front = faces[0] as SetFace;
  const fo: V3 = [x, 0, z0];
  const dw = typeof piece.doorWidth === 'number' ? piece.doorWidth : Math.min(0.5, W * 0.22);
  const dh = typeof piece.doorHeight === 'number' ? Math.min(piece.doorHeight, H * 0.9) : Math.min(H * 0.62, 0.95);
  const dx = typeof piece.doorOffset === 'number' ? -piece.doorOffset : 0;
  const door = planeRect(fo, front.n, dx, dh / 2, dw, dh);
  const ws = typeof piece.windowSize === 'number' ? Math.min(piece.windowSize, W * 0.22, H * 0.4) : Math.min(0.42, W * 0.17, H * 0.3);
  const decals: SetDecal[] = [{ pts: door, mat: 'door', lines: patternLines('planks', door, front.n, 'door') }];
  for (const side of [-1, 1]) {
    // keep windows off the door (town buildings have their door off-centre)
    const wx = -side * W * 0.3;
    if (Math.abs(wx - dx) < dw / 2 + ws / 2 + 0.05 && H * 0.58 - ws / 2 < dh) continue;
    const win = planeRect(fo, front.n, wx, H * 0.58, ws, ws);
    const c: V3 = [(win[0]![0] + win[2]![0]) / 2, (win[0]![1] + win[2]![1]) / 2, z0];
    decals.push({ pts: win, mat: 'window', lines: [[[win[0]![0], c[1], z0], [win[1]![0], c[1], z0]], [[c[0], win[0]![1], z0], [c[0], win[2]![1], z0]]] });
  }
  const gr = R * 0.2;
  const gw: V3[] = [];
  for (let i = 0; i < 10; i++) gw.push([x + Math.cos((i / 10) * Math.PI * 2) * gr, H + R * 0.38 + Math.sin((i / 10) * Math.PI * 2) * gr, z0]);
  decals.push({ pts: gw, mat: 'window' });
  front.decals = decals;
  // one window on each side wall
  for (const f of faces) {
    if (Math.abs(f.n[0]) < 0.9) continue;
    const cx = f.n[0] > 0 ? x + W / 2 : x - W / 2;
    const win: V3[] = [[cx, H * 0.45, z - ws / 2], [cx, H * 0.45, z + ws / 2], [cx, H * 0.45 + ws, z + ws / 2], [cx, H * 0.45 + ws, z - ws / 2]];
    f.decals = [{ pts: win, mat: 'window' }];
  }
  const b = faceBounds(faces);
  return [{ id: String(piece.id), pieceId: String(piece.id), faces, ...b }];
}

/** A square tower: plain box (optionally crenellated) with an optional pyramid roof and flag. */
export function buildTower(id: string, pieceId: string, cx: number, cz: number, size: number, H: number, roof: string | null, stone: string, flag: string | null): SetPart {
  const prof = roof ? ([[cx - size / 2, 0], [cx + size / 2, 0], [cx + size / 2, H], [cx - size / 2, H]] as P2[]) : crenelProfile(cx - size / 2, cx + size / 2, H, 0.22, 0.22);
  const faces = extrudeProfile(prof, 'z', cz - size / 2, cz + size / 2, { front: 'stone', side: 'stone', top: 'stoneTop', color: stone });
  decorateFaces(faces, { stone: 'stone' }, id);
  const front = faces[0] as SetFace;
  const slit = planeRect([cx, 0, cz - size / 2], front.n, 0, H * 0.62, Math.min(0.14, size * 0.18), Math.min(0.5, H * 0.18));
  front.decals = [{ pts: slit, mat: 'gate' }];
  if (roof) {
    const rh = size * 1.25;
    faces.push(...pyramidFaces(cx, cz, H, size / 2 + 0.12, rh, 'roof', roof));
    if (flag) {
      const top: V3 = [cx, H + rh, cz];
      const poleTop: V3 = [cx, H + rh + 0.7, cz];
      faces.push({ pts: [poleTop, [cx + 0.55, H + rh + 0.55, cz], [cx, H + rh + 0.4, cz]], n: [0, 0, -1], mat: 'flag', color: flag, twoSided: true, lines: [[top, poleTop]] });
    }
  }
  const b = faceBounds(faces);
  return { id, pieceId, faces, ...b };
}

/** A crenellated stretch of wall between (u0, u1) along x (axis 'z') or along z (axis 'x'). */
export function buildWallSegment(id: string, pieceId: string, axis: string, u0: number, u1: number, center: number, thick: number, H: number, stone: string, gate: boolean): SetPart {
  const prof = crenelProfile(u0, u1, H, 0.28, 0.26);
  const faces = extrudeProfile(prof, axis, center - thick / 2, center + thick / 2, { front: 'stone', side: 'stone', top: 'stoneTop', color: stone });
  decorateFaces(faces, { stone: 'stone' }, id);
  if (gate && axis === 'z') {
    const front = faces[0] as SetFace;
    const gw = Math.min(1.3, (u1 - u0) * 0.25);
    const gh = Math.min(H * 0.62, 1.9);
    const cx = (u0 + u1) / 2;
    const zf = center - thick / 2;
    const arch: V3[] = [[cx - gw / 2, 0, zf], [cx + gw / 2, 0, zf]];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI;
      arch.push([cx + Math.cos(a) * (gw / 2), gh - gw / 2 + Math.sin(a) * (gw / 2), zf]);
    }
    const bars: V3[][] = [];
    for (let k = 1; k < 5; k++) bars.push([[cx - gw / 2 + (gw * k) / 5, 0, zf], [cx - gw / 2 + (gw * k) / 5, gh, zf]]);
    bars.push([[cx - gw / 2, gh * 0.45, zf], [cx + gw / 2, gh * 0.45, zf]]);
    front.decals = [{ pts: arch, mat: 'gate', lines: bars }];
  }
  const b = faceBounds(faces);
  return { id, pieceId, faces, ...b };
}

export function buildCastle(piece: Loose): SetPart[] {
  const W = Math.max(2, Number(piece.width) || 8);
  const D = Math.max(2, Number(piece.depth) || 5);
  const H = Math.max(0.8, Number(piece.height) || 3);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const id = String(piece.id);
  const stone = piece.color || '#C9C1B0';
  const roof = piece.accent || '#3F64A8';
  const t = Math.max(0.8, Math.min(W, D) * 0.22);
  const thick = Math.max(0.3, t * 0.4);
  const parts: SetPart[] = [];
  const xl = x - W / 2 + t / 2;
  const xr = x + W / 2 - t / 2;
  const zf = z - D / 2 + t / 2;
  const zb = z + D / 2 - t / 2;
  parts.push(buildWallSegment(id + '_wb', id, 'z', xl, xr, zb, thick, H, stone, false));
  parts.push(buildWallSegment(id + '_wl', id, 'x', zf, zb, xl, thick, H, stone, false));
  parts.push(buildWallSegment(id + '_wr', id, 'x', zf, zb, xr, thick, H, stone, false));
  const keepW = W * 0.34;
  const keepD = D * 0.36;
  const keepH = H * 1.7;
  const keep = extrudeProfile(crenelProfile(x - keepW / 2, x + keepW / 2, keepH, 0.3, 0.28), 'z', z + D * 0.05 - keepD / 2, z + D * 0.05 + keepD / 2, { front: 'stone', side: 'stone', top: 'stoneTop', color: stone });
  decorateFaces(keep, { stone: 'stone' }, id + 'keep');
  const kf = keep[0] as SetFace;
  const kd: SetDecal[] = [];
  for (const side of [-1, 0, 1]) {
    const win = planeRect([x, 0, z + D * 0.05 - keepD / 2], kf.n, -side * keepW * 0.28, keepH * 0.7, 0.22, 0.42);
    kd.push({ pts: win, mat: 'window' });
  }
  kf.decals = kd;
  parts.push({ id: id + '_keep', pieceId: id, faces: keep, ...faceBounds(keep) });
  parts.push(buildWallSegment(id + '_wf', id, 'z', xl, xr, zf, thick, H, stone, true));
  for (const cz of [zb, zf]) {
    for (const cx of [xl, xr]) {
      parts.push(buildTower(id + '_t' + (cx < x ? 'l' : 'r') + (cz < z ? 'f' : 'b'), id, cx, cz, t, H * 1.45, roof, stone, cz < z ? '#E24B4B' : null));
    }
  }
  return parts;
}

export function buildCastleWall(piece: Loose): SetPart[] {
  const W = Math.max(0.5, Number(piece.width) || 8);
  const D = Math.max(0.2, Number(piece.depth) || 0.8);
  const H = Math.max(0.3, Number(piece.height) || 2.4);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const id = String(piece.id);
  const stone = piece.color || '#C9C1B0';
  const parts: SetPart[] = [buildWallSegment(id + '_w', id, 'z', x - W / 2, x + W / 2, z, D, H, stone, false)];
  if (piece.towers) {
    const t = Math.max(0.9, D * 1.6);
    parts.push(buildTower(id + '_tl', id, x - W / 2, z, t, H * 1.35, piece.accent || null, stone, null));
    parts.push(buildTower(id + '_tr', id, x + W / 2, z, t, H * 1.35, piece.accent || null, stone, null));
  }
  return parts;
}

/**
 * A flat-topped slab (town ground steps, terraces): a straight box whose top is covered like a mini cliff
 * (covering sheet + scalloped lip) or left as plain card (`covering: 'none'`). `material` picks the side print:
 * 'earth' (strata), 'stone' (blocks) or 'wood' (planks).
 */
export function buildSlab(piece: Loose): SetPart[] {
  const W = Math.max(0.05, Number(piece.width) || 1);
  const D = Math.max(0.05, Number(piece.depth) || 1);
  const H = Math.max(0.02, Number(piece.height) || 1);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const id = String(piece.id);
  const seed = String(piece.seed || piece.id);
  const covering = piece.covering || 'none';
  const covered = covering !== 'none';
  const material = piece.material || 'earth';
  const side = material === 'wood' ? 'brick' : material === 'stone' ? 'stone' : 'cliff';
  const top = covered ? 'cover' : material === 'wood' ? 'brickTop' : material === 'stone' ? 'stoneTop' : 'cliffTop';
  const prof: P2[] = [[x - W / 2, 0], [x + W / 2, 0], [x + W / 2, H], [x - W / 2, H]];
  const faces = extrudeProfile(prof, 'z', z - D / 2, z + D / 2, { front: side, side, top, color: piece.color, topColor: covered ? undefined : piece.color });
  decorateFaces(faces, { cliff: 'strata', stone: 'stone', brick: material === 'wood' ? 'planks' : 'brick' }, seed);
  if (covered) {
    const rng = createRng('slablip|' + seed);
    const lip = Math.min(0.22, H * 0.3);
    const front = faces[0] as SetFace;
    const z0 = z - D / 2;
    const pts: V3[] = [[x - W / 2, H, z0], [x + W / 2, H, z0]];
    const k = Math.max(2, Math.round(W / 0.35));
    for (let i = k; i >= 0; i--) pts.push([x - W / 2 + (W * i) / k, H - lip * (i % 2 === 0 ? 1 : 0.55 + 0.2 * rng.next()), z0]);
    front.decals = [{ pts, mat: 'cover' }];
  }
  return [{ id, pieceId: id, faces, ...faceBounds(faces) }];
}

/** A plain card box (posts, plinths, landmark stand-ins). */
export function buildBox(piece: Loose): SetPart[] {
  const W = Math.max(0.02, Number(piece.width) || 1);
  const D = Math.max(0.02, Number(piece.depth) || 1);
  const H = Math.max(0.02, Number(piece.height) || 1);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const id = String(piece.id);
  const mat = piece.material === 'wood' ? 'brick' : 'stone';
  const prof: P2[] = [[x - W / 2, 0], [x + W / 2, 0], [x + W / 2, H], [x - W / 2, H]];
  const faces = extrudeProfile(prof, 'z', z - D / 2, z + D / 2, { front: mat, side: mat, top: mat + 'Top', color: piece.color || (mat === 'stone' ? '#C9C1B0' : '#A8743F') });
  if (W > 0.3 && H > 0.3) decorateFaces(faces, { stone: 'stone', brick: 'planks' }, String(piece.seed || piece.id));
  return [{ id, pieceId: id, faces, ...faceBounds(faces) }];
}

/** A wooden ladder: two rails and rungs (thin boxes), climbing `height` at x / z. */
export function buildLadder(piece: Loose): SetPart[] {
  const H = Math.max(0.2, Number(piece.height) || 1);
  const x = Number(piece.x) || 0;
  const z = Number(piece.z) || 0;
  const W = Math.max(0.3, Number(piece.width) || 0.7);
  const id = String(piece.id);
  const color = piece.color || '#8A5A34';
  const faces: SetFace[] = [];
  for (const sx of [-1, 1]) {
    const rx = x + (sx * W) / 2;
    faces.push(...extrudeProfile([[rx - 0.05, 0], [rx + 0.05, 0], [rx + 0.05, H + 0.3], [rx - 0.05, H + 0.3]], 'z', z - 0.05, z + 0.05, { front: 'brick', side: 'brick', top: 'brickTop', color }));
  }
  const n = Math.max(2, Math.round(H / 0.4));
  for (let i = 1; i <= n; i++) {
    const y = (H * i) / (n + 0.3);
    faces.push(...extrudeProfile([[x - W / 2, y - 0.035], [x + W / 2, y - 0.035], [x + W / 2, y + 0.035], [x - W / 2, y + 0.035]], 'z', z - 0.035, z + 0.035, { front: 'brick', side: 'brick', top: 'brickTop', color }));
  }
  return [{ id, pieceId: id, faces, ...faceBounds(faces) }];
}

/** Moves every point of the parts up by dy (set pieces standing on raised ground). */
export function liftParts(parts: SetPart[], dy: number): SetPart[] {
  if (!dy) return parts;
  const up = (p: V3): V3 => [p[0], p[1] + dy, p[2]];
  for (const part of parts) {
    for (const f of part.faces) {
      f.pts = f.pts.map(up);
      if (f.lines) f.lines = f.lines.map((ln) => ln.map(up));
      if (f.crease) f.crease = f.crease.map(up);
      if (f.decals) for (const d of f.decals) {
        d.pts = d.pts.map(up);
        if (d.lines) d.lines = d.lines.map((ln) => ln.map(up));
      }
    }
    part.y1 += dy;
  }
  return parts;
}

/** Builds every part of a set piece (villages / castles produce several parts). */
export function buildSetPiece(piece: Loose): SetGeometry {
  if (!piece || typeof piece !== 'object') return { parts: [] };
  let parts: SetPart[] = [];
  if (piece.type === 'cliff') parts = buildMiniCliff(piece);
  else if (piece.type === 'tallCliff') parts = buildCliff(piece);
  else if (piece.type === 'stairs') parts = buildStairs(piece);
  else if (piece.type === 'house') parts = buildHouse(piece);
  else if (piece.type === 'village') {
    for (const h of villageLayout(piece)) for (const p of buildHouse(h)) parts.push(Object.assign(p, { pieceId: String(piece.id) }));
  } else if (piece.type === 'castle') parts = buildCastle(piece);
  else if (piece.type === 'castleWall') parts = buildCastleWall(piece);
  else if (piece.type === 'slab') parts = buildSlab(piece);
  else if (piece.type === 'box') parts = buildBox(piece);
  else if (piece.type === 'ladder') parts = buildLadder(piece);
  if (typeof piece.y === 'number' && piece.y) liftParts(parts, piece.y);
  return { parts };
}

export const SET_PIECE_FUNCTIONS = [
  polygonArea, faceBasis, patternLines, extrudeProfile, pyramidFaces, crenelProfile, faceBounds, decorateFaces,
  planeRect, buildCliff, buildMiniCliff, buildStairs, buildHouse, buildTower, buildWallSegment, buildCastle, buildCastleWall,
  buildSlab, buildBox, buildLadder, liftParts, buildSetPiece,
] as const;

export function setPiecesSource(): string {
  return SET_PIECE_FUNCTIONS.map((f) => f.toString()).join('\n\n');
}
