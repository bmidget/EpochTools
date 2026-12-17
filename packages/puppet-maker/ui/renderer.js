// Shared puppet renderer for every preview in the Puppet Maker studio.
// Layer composition (garments), clip poses and feature faces come from the tested engine
// modules in src/engine (served type-stripped), so the browser draws exactly what the docs
// and tests describe (docs/puppets/).
import { composeViewNodes, sortForDraw, movedDepthOf } from '../src/engine/layers.ts';
import { layoutFeatureFace, featureFaceSprites } from '../src/engine/face.ts';
import { skinJointsFor, jointTwist, alongJoint, deformPoint, deformInternalLimbPoint, deformInternalLimbTransform } from '../src/engine/skin.ts';
import { solveReach, blendTarget } from '../src/engine/reach.ts';
import { heldViewOf, gripAxisOf, itemSpriteRotation } from '../src/engine/held.ts';
import { resolveLimbDepths } from '../src/engine/clips.ts';

/** Anatomical swing of each limb (+ = forward) from a procedural frame (walks): the upper segment's drive. */
export function walkSwing(nodes, frame, facing = 1) {
  const out = {};
  for (const n of nodes) {
    const m = motionOf(n);
    if (!m || m.type !== 'limb' || (m.segment || 0) !== 0 || !m.side) continue;
    const key = `${m.chain}_${m.side}`;
    if (key in out) continue;
    const lp = limbPoseFor(n, frame);
    if (lp) out[key] = (-lp.upperRotDeg) * facing;
  }
  return out;
}

export const spriteCache = new Map();

export function loadImg(relPath) {
  if (!relPath) return null;
  if (spriteCache.has(relPath)) return spriteCache.get(relPath);
  const img = new Image();
  img.src = '/api/sprite?path=' + encodeURIComponent(relPath);
  spriteCache.set(relPath, img);
  return img;
}

export function clearSpriteCache(prefix) {
  for (const key of [...spriteCache.keys()]) {
    if (!prefix || key.startsWith(prefix)) spriteCache.delete(key);
  }
}

/** Resolves when every listed image has loaded (or failed). */
export function whenLoaded(images) {
  // addEventListener (not onload=) so the same cached image can be awaited by several callers
  return Promise.all(
    [...new Set(images.filter(Boolean))].map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise((r) => {
            img.addEventListener('load', r, { once: true });
            img.addEventListener('error', r, { once: true });
          })
    )
  );
}

export function rigOf(puppet) {
  return puppet ? puppet.rig || puppet.rigSpec || null : null;
}

/** Starts loading every sprite a puppet (and an optional held item) can show. */
export function preloadPuppet(puppet, itemId) {
  const imgs = [];
  if (!puppet) return imgs;
  const rigSpec = rigOf(puppet);
  const root = rigSpec?.spriteRoot || puppet.spriteRoot;
  if (rigSpec?.views) {
    for (const viewKey of ['front', 'back']) {
      const nodes = rigSpec.views[viewKey]?.nodes || [];
      for (const n of nodes) {
        if (n.sprite) imgs.push(loadImg(root + '/' + n.sprite + '.png'));
        if (n.facelessSprite) imgs.push(loadImg(root + '/' + n.facelessSprite + '.png'));
        if (n.holdSprite) imgs.push(loadImg(root + '/' + n.holdSprite + '.png'));
      }
    }
  }
  if (puppet.face) {
    if (puppet.face.headSprite) imgs.push(loadImg(puppet.spriteRoot + '/' + puppet.face.headSprite + '.png'));
    for (const st of Object.values(puppet.face.states || {})) {
      for (const val of Object.values(st.layers || {})) {
        const sp = typeof val === 'string' ? val : val?.sprite;
        if (!sp) continue;
        const p = sp.startsWith('/') ? sp.slice(1) + '.png' : puppet.spriteRoot + '/' + sp + '.png';
        imgs.push(loadImg(p));
      }
    }
  }
  if (itemId) {
    imgs.push(loadImg('Items/' + itemId + '/front.png'));
    imgs.push(loadImg('Items/' + itemId + '/back.png'));
  }
  return imgs;
}

/** Preloads garment sprites and feature-face sprites. */
export function preloadExtras(garments = [], features = null, faceSets = []) {
  const imgs = [];
  for (const g of garments) {
    for (const v of Object.values(g.views || {})) for (const pc of v?.pieces || []) imgs.push(loadImg(g.spriteRoot + '/' + pc.sprite + '.png'));
  }
  for (const sp of featureFaceSprites(features, faceSets)) imgs.push(loadImg(sp + '.png'));
  return imgs;
}

function drawSpriteOrBox(ctx, cx, cy, pose, img, targetH, fallbackW, fallbackH, fallbackColor) {
  ctx.save();
  ctx.translate(cx + pose.x * 1.4, cy + pose.y * 1.4);
  ctx.rotate((pose.rotationDeg * Math.PI) / 180);
  if (img && img.complete && img.naturalWidth > 0) {
    const scale = (targetH / img.naturalHeight) * (pose.scaleX || 1);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
  } else {
    ctx.fillStyle = fallbackColor;
    ctx.fillRect(-fallbackW / 2, -fallbackH / 2, fallbackW, fallbackH);
  }
  ctx.restore();
}

/** The limb pose an animation frame gives a chain (arm/leg) on a side (l/r). */
export function limbDrive(frame, chain, side, phase) {
  const g = frame.pose.gait;
  const p = frame.pose.parts;
  const hasPhase = typeof phase === 'number' && Number.isFinite(phase);
  if ((frame.pose.state === 'Walk' || frame.pose.clip) && g) {
    const table = chain === 'arm' ? g.armTable : g.legTable;
    if (hasPhase && table && table.length) return sampleGaitTable(table, phase);
    if (chain === 'arm') return side === 'l' ? g.armL : g.armR;
    return side === 'l' ? g.legL : g.legR;
  }
  // outside the walk cycle: limbs near phase 0 move like the right limb, near 0.5 like the left
  const asRight = hasPhase ? phaseSign(phase) > 0 : side === 'r';
  let upper;
  if (chain === 'arm') upper = asRight ? p.leadArm.rotationDeg : p.offArm.rotationDeg;
  else upper = asRight ? p.legs.rotationDeg : -p.legs.rotationDeg;
  return { upperRotDeg: upper, midRotDeg: 0, endRotDeg: 0 };
}

/** +1 for phases nearer 0 (with the right limb), -1 nearer 0.5 (with the left). */
export function phaseSign(phase) {
  const f = ((phase % 1) + 1) % 1;
  return f < 0.25 || f >= 0.75 ? 1 : -1;
}

/** Interpolated pose from a gait table (entry k = k/N of a stride after the right leg). */
export function sampleGaitTable(table, phase) {
  const n = table.length;
  const f = (((phase % 1) + 1) % 1) * n;
  const i0 = Math.floor(f) % n;
  const i1 = (i0 + 1) % n;
  const t = f - Math.floor(f);
  const a = table[i0];
  const b = table[i1];
  const mix = (k) => (a[k] || 0) + ((b[k] || 0) - (a[k] || 0)) * t;
  return { upperRotDeg: mix('upperRotDeg'), midRotDeg: mix('midRotDeg'), endRotDeg: mix('endRotDeg'), upperStretch: 0, midStretch: 0 };
}

/** How strongly wings beat in each animation state. */
const FLAP_STRENGTH = { Idle: 0.35, Walk: 0.6, Jump: 1, Attack: 0.8, Defend: 0.25, Hit: 0.9, Staggered: 0.5 };

/**
 * Wing beat rotation (deg) for a flap motion at time t. `strength` scales the
 * amplitude (0..1). Unmirrored, positive amplitude raises a wing that sticks out
 * to the right (counter-clockwise on screen).
 */
export function flapAngle(m, t, strength = 1) {
  const s = Math.sin(2 * Math.PI * ((m.speed ?? 1.6) * t + (m.phase ?? 0)));
  const a = (m.restAngle ?? 0) + (m.amplitude ?? 28) * strength * s;
  return m.mirror ? a : -a;
}

const LEGACY_MOTION = {
  arm_l: { type: 'limb', chain: 'arm', side: 'l', segment: 0, gain: 1 },
  arm_r: { type: 'limb', chain: 'arm', side: 'r', segment: 0, gain: 1 },
  leg_l: { type: 'limb', chain: 'leg', side: 'l', segment: 0, gain: 1 },
  leg_r: { type: 'limb', chain: 'leg', side: 'r', segment: 0, gain: 1 },
  torso: { type: 'body' },
  head: { type: 'head' },
};

export function motionOf(n) {
  return n.motion || LEGACY_MOTION[n.id] || null;
}

/** Limb pose for a node with a limb driver (scaled by gain, optionally mirrored). */
export function limbPoseFor(n, frame) {
  const m = motionOf(n);
  if (!m || m.type !== 'limb') return null;
  const d = limbDrive(frame, m.chain, m.side, m.phase);
  const k = (m.gain ?? 1) * (m.mirror ? -1 : 1);
  // bendDir -1 flips the knee/elbow (hocks, insect legs) while the foot keeps its ground angle
  const b = m.bendDir === -1 ? -1 : 1;
  const mid = d.midRotDeg * k;
  // footLock 1: the end segment keeps its ground angle (a human foot); 0: it follows the shin
  const lock = Math.max(0, Math.min(1, m.footLock ?? 1));
  return { upperRotDeg: d.upperRotDeg * k, midRotDeg: mid * b, endRotDeg: (d.endRotDeg * k + mid * (1 - b)) * lock };
}

function hashPhase(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((h >>> 0) % 628) / 100;
}

/**
 * World transforms (rig units, y up) of every node for a frame.
 * `opts.physics` (optional, per canvas) carries spring state between frames;
 * `opts.bodyDy` lifts the body root (foot planting).
 */
export function computeNodeHierarchy(nodes, frame, opts = {}) {
  const byId = new Map();
  for (const n of nodes) byId.set(n.id, n);
  const world = new Map();
  const gait = frame.pose.gait;
  const p = frame.pose.parts;
  const phys = opts.physics || null;
  const simulate = !!phys && opts.simulate !== false;
  const dt = phys ? phys.dt : 0;

  function localMotion(n, parWorld, restWorld) {
    let rotDeg = 0;
    let dx = 0;
    let dy = 0;
    if (n.id === 'body') {
      rotDeg = gait.bodyRotDeg;
      dx = gait.bodyOffsetX;
      dy = gait.bodyOffsetY + (opts.bodyDy || 0);
      return { rotDeg, dx, dy };
    }
    const m = motionOf(n);
    if (!m) return { rotDeg, dx, dy };
    if (m.type === 'body') {
      rotDeg = p.torso.rotationDeg + gait.torsoRotDeg;
      dx = p.torso.x * 2.2;
      dy = -p.torso.y * 1.4;
    } else if (m.type === 'head') {
      rotDeg = p.head.rotationDeg + gait.headRotDeg;
      dx = frame.pose.face?.headShakeOffset || 0;
    } else if (m.type === 'limb') {
      const lp = limbPoseFor(n, frame);
      rotDeg = [lp.upperRotDeg, lp.midRotDeg, lp.endRotDeg][m.segment || 0] || 0;
    } else if (m.type === 'spring') {
      rotDeg = springStep(n, m, parWorld, restWorld);
    } else if (m.type === 'soft') {
      const r = softStep(n, m, restWorld);
      return { rotDeg: r.rot, dx: r.dx, dy: r.dy, sx: r.sx, sy: r.sy };
    } else if (m.type === 'flap') {
      rotDeg = flapAngle(m, frame.t || 0, flapStrength(n));
    }
    return { rotDeg, dx, dy };
  }

  // wing strength eases between animation states instead of jumping
  function flapStrength(n) {
    const target = FLAP_STRENGTH[frame.pose.state] ?? 0.5;
    if (!phys) return target;
    let st = phys.nodes.get(n.id);
    if (!st) {
      st = { strength: target };
      phys.nodes.set(n.id, st);
    }
    if (simulate && dt > 0) st.strength += (target - st.strength) * Math.min(1, dt * 4);
    return st.strength;
  }

  // Soft body (breasts, belly): a damped mass on a spring riding on the body —
  // it lags behind the body's acceleration, squashes/stretches a little and
  // swells with the idle breathing.
  function softStep(n, m, attach) {
    const amt = Math.max(0.5, m.amountPx ?? 6);
    const breath = (p.torso.scaleY - 1) * (m.breath ?? 1);
    const squash = m.squash ?? 0.05;
    if (!phys) return { rot: 0, dx: 0, dy: 0, sx: 1 - breath * 0.4, sy: 1 + breath };
    const ay = attach.y + (frame.pose.jumpHeight || 0);
    let st = phys.nodes.get(n.id);
    if (!st) {
      st = { ox: 0, oy: 0, vx: 0, vy: 0, px: attach.x, py: ay, pvx: 0, pvy: 0 };
      phys.nodes.set(n.id, st);
    }
    if (simulate && dt > 0) {
      const avx = (attach.x - st.px) / dt;
      const avy = (ay - st.py) / dt;
      const lim = 6000;
      const accx = Math.max(-lim, Math.min(lim, (avx - st.pvx) / dt));
      const accy = Math.max(-lim, Math.min(lim, (avy - st.pvy) / dt));
      const k = m.stiffness ?? 90;
      const c = m.damping ?? 8;
      const steps = Math.max(1, Math.ceil(dt * 240));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        st.vx += (-k * st.ox - c * st.vx - accx) * h;
        st.vy += (-k * st.oy - c * st.vy - accy) * h;
        st.ox += st.vx * h;
        st.oy += st.vy * h;
      }
      // keep the state bounded (3× the visible range); the display saturates smoothly
      const d = Math.hypot(st.ox, st.oy);
      if (d > amt * 3) {
        st.ox *= (amt * 3) / d;
        st.oy *= (amt * 3) / d;
        st.vx *= 0.6;
        st.vy *= 0.6;
      }
      st.px = attach.x;
      st.py = ay;
      st.pvx = avx;
      st.pvy = avy;
    }
    const ox = amt * Math.tanh(st.ox / amt);
    const oy = amt * Math.tanh(st.oy / amt);
    const stretch = (-oy / amt) * squash;
    return {
      rot: (ox / amt) * 3,
      dx: ox,
      dy: oy,
      sx: 1 - stretch * 0.5 - breath * 0.4,
      sy: 1 + stretch + breath,
    };
  }

  // Damped pendulum: hangs toward gravity, lags behind the attachment's motion.
  function springStep(n, m, parWorld, attach) {
    if (!phys) return 0;
    let st = phys.nodes.get(n.id);
    const ay = attach.y + (frame.pose.jumpHeight || 0);
    if (!st) {
      st = { r: 0, v: 0, px: attach.x, py: ay };
      phys.nodes.set(n.id, st);
    }
    if (simulate && dt > 0) {
      const vx = (attach.x - st.px) / dt;
      const vy = (ay - st.py) / dt;
      const side = n.side === 'l' ? 1 : n.side === 'r' ? -1 : 0;
      const sway = (m.sway || 0) * Math.sin(frame.t * 1.9 + hashPhase(n.id));
      const target = -parWorld.rotDeg * (m.gravity ?? 0.7) - vx * (m.inertia ?? 0.05) + vy * (m.inertia ?? 0.05) * 0.5 * side + sway;
      const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        const acc = (m.stiffness ?? 60) * (target - st.r) - (m.damping ?? 6) * st.v;
        st.v += acc * h;
        st.r += st.v * h;
      }
      const lim = m.maxAngle ?? 35;
      if (st.r > lim) { st.r = lim; st.v *= -0.3; }
      if (st.r < -lim) { st.r = -lim; st.v *= -0.3; }
      st.px = attach.x;
      st.py = ay;
    }
    return st.r;
  }

  function resolve(id) {
    if (world.has(id)) return world.get(id);
    const n = byId.get(id);
    if (!n) return { x: 0, y: 0, rotDeg: 0 };
    if (!n.parent || !byId.has(n.parent)) {
      const mot = localMotion(n, { x: 0, y: 0, rotDeg: 0 }, { x: n.x, y: n.y });
      const res = { x: n.x + mot.dx, y: n.y + mot.dy, rotDeg: mot.rotDeg };
      world.set(id, res);
      return res;
    }
    const parNode = byId.get(n.parent);
    const parWorld = resolve(n.parent);
    const rad = (-parWorld.rotDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const place = (dx, dy) => {
      const relX = n.x - parNode.x + dx;
      const relY = n.y - parNode.y + dy;
      return { x: parWorld.x + relX * cos - relY * sin, y: parWorld.y + relX * sin + relY * cos };
    };
    const attach = place(0, 0);
    const mot = localMotion(n, parWorld, attach);
    const pos = mot.dx || mot.dy ? place(mot.dx, mot.dy) : attach;
    const res = { x: pos.x, y: pos.y, rotDeg: parWorld.rotDeg + mot.rotDeg, sx: mot.sx ?? 1, sy: mot.sy ?? 1 };
    world.set(id, res);
    return res;
  }

  for (const n of nodes) resolve(n.id);
  return world;
}

/**
 * World position (rig units, y up) of a point given in a node's sprite pixels,
 * following the same segment rotations drawBentLimbNode applies.
 */
export function spritePointToWorld(node, wtf, limbPose, sx, sy, imgH) {
  const pivX = (node.pivotX ?? 0.5);
  const pivY = 1 - (node.pivotY ?? 0.5);
  // sprite px relative to pivot, canvas orientation (y down)
  let x = sx;
  let y = sy;
  const joints = node.joints || [];
  const rot = (px, py, cx, cy, deg) => {
    const r = (deg * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const dx = px - cx;
    const dy = py - cy;
    return [cx + dx * c - dy * s, cy + dx * s + dy * c];
  };
  // pivot in sprite px needs the sprite size: pivot fractions × size
  const W = node.__w || 0;
  const H = imgH || node.__h || 0;
  if (limbPose && joints.length >= 1) {
    const j0 = joints[0];
    const j1 = joints[1];
    const axes = limbCutAxes({ x: pivX * W, y: pivY * H }, j0, j1);
    const past = (q, j, n) => (axes ? (q.x - j.x) * n.x + (q.y - j.y) * n.y > 0 : q.y > j.y);
    const q0 = { x: sx, y: sy };
    if (j1 && past(q0, j1, axes?.n1)) [x, y] = rot(x, y, j1.x, j1.y, limbPose.endRotDeg || 0);
    if (past(q0, j0, axes?.n0)) [x, y] = rot(x, y, j0.x, j0.y, limbPose.midRotDeg || 0);
  }
  const ox = x - pivX * W;
  const oy = y - pivY * H;
  const r = (wtf.rotDeg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const cx = ox * c - oy * s;
  const cy = ox * s + oy * c;
  return { x: wtf.x + cx, y: wtf.y - cy };
}

/**
 * World point of a sprite-pixel position on a node whose sprite bends at internal joints
 * (single-sprite limbs), with the rotation of the segment it lies on.
 */
function jointedPointWorld(par, pw, lp, sx, sy, H) {
  const p0 = spritePointToWorld(par, pw, lp, sx, sy, H);
  const p1 = spritePointToWorld(par, pw, lp, sx + 10, sy, H);
  return { x: p0.x, y: p0.y, rotDeg: (-Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI };
}

/**
 * Grip nodes (`hand_*`, no sprite) hanging off a single-sprite limb with internal joints follow its
 * elbow / wrist bends — otherwise a held sword stays where a straight arm's wrist would be.
 */
export function followInternalJoints(nodes, world, frame, root) {
  for (const n of nodes) {
    if (n.sprite || !n.parent || n.garment) continue;
    const par = nodes.find((q) => q.id === n.parent);
    if (!par || par.garment || !par.joints || !par.joints.length || !par.sprite) continue;
    const lp = limbPoseFor(par, frame);
    if (!lp) continue;
    const img = loadImg(root + '/' + par.sprite + '.png');
    if (!img || !img.complete || !img.naturalWidth) continue;
    par.__w = img.naturalWidth;
    par.__h = img.naturalHeight;
    const pw = world.get(par.id);
    if (!pw) continue;
    const sx = (par.pivotX ?? 0.5) * img.naturalWidth + (n.x - par.x);
    const sy = (1 - (par.pivotY ?? 0.5)) * img.naturalHeight - (n.y - par.y);
    const wp = jointedPointWorld(par, pw, lp, sx, sy, img.naturalHeight);
    const prev = world.get(n.id) || {};
    // the grip's own rest rotation relative to its parent is 0 in our rigs: keep the segment's rotation
    world.set(n.id, { ...prev, x: wp.x, y: wp.y, rotDeg: wp.rotDeg });
  }
  return world;
}

/** Vertical lift that puts the lowest foot of a walking puppet exactly on the ground. */
function groundLift(nodes, frame, world, root) {
  let lowest = Infinity;
  for (const n of nodes) {
    const m = motionOf(n);
    if (!m || m.type !== 'limb' || m.chain !== 'leg' || n.garment) continue;
    const img = n.sprite ? loadImg(root + '/' + n.sprite + '.png') : null;
    if (!img || !img.complete || !img.naturalWidth) continue;
    n.__w = img.naturalWidth;
    n.__h = img.naturalHeight;
    const wtf = world.get(n.id);
    if (!wtf) continue;
    let pts = n.sole;
    if (!pts) {
      // legacy rigs: the tip of the leg along its rest axis
      if (!n.length || n.axis == null || m.segment !== 0) continue;
      const a = (n.axis * Math.PI) / 180;
      const px = (n.pivotX ?? 0.5) * img.naturalWidth + Math.cos(a) * n.length;
      const py = (1 - (n.pivotY ?? 0.5)) * img.naturalHeight - Math.sin(a) * n.length;
      pts = [[px, py]];
    }
    const lp = n.joints && n.joints.length ? limbPoseFor(n, frame) : null;
    for (const [sx, sy] of pts) {
      const wp = spritePointToWorld(n, wtf, lp, sx, sy, img.naturalHeight);
      if (wp.y < lowest) lowest = wp.y;
    }
  }
  return Number.isFinite(lowest) ? -lowest : null;
}

export function drawRigNode(ctx, cx, groundY, scaleFactor, node, img, rotDeg, dx, dy, sx = 1, sy = 1) {
  if (!img || !img.complete || img.naturalWidth === 0) return;
  ctx.save();
  const px = cx + (node.x + dx) * scaleFactor;
  const py = groundY - (node.y + dy) * scaleFactor;
  ctx.translate(px, py);
  ctx.rotate((rotDeg * Math.PI) / 180);
  if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
  if (node.fit) ctx.transform(node.fit[0], node.fit[1], node.fit[2], node.fit[3], 0, 0);
  const w = img.naturalWidth * scaleFactor;
  const h = img.naturalHeight * scaleFactor;
  const ax = (node.pivotX ?? 0.5) * w;
  const ay = (1 - (node.pivotY ?? 0.5)) * h;
  ctx.drawImage(img, -ax, -ay, w, h);
  ctx.restore();
}

/**
 * Draws a part with soft joints (docs/puppets/layers-and-outfits.md#soft-joints): regions away from
 * the joints are drawn rigidly (clipped by half-planes at the band edges, turned about the joint when
 * they lie beyond it); inside each joint band the sprite is cut into thin strips across the bone and
 * every strip is mapped triangle by triangle onto its deformed position, so edges always match.
 */
export function drawSkinnedNode(ctx, cx, groundY, scaleFactor, node, worldTf, img, joints) {
  if (!img || !img.complete || !img.naturalWidth) return;
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const px = (node.pivotX ?? 0.5) * W;
  const py = (1 - (node.pivotY ?? 0.5)) * H;
  const M = node.fit || [1, 0, 0, 1];
  const det = M[0] * M[3] - M[1] * M[2] || 1;
  const Minv = [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det];
  // bone space B = M · (sprite px − pivot); texture coords = M⁻¹ · B + pivot
  const toTex = (b) => ({ x: Minv[0] * b.x + Minv[2] * b.y + px, y: Minv[1] * b.x + Minv[3] * b.y + py });
  const e = 0.6 / Math.max(0.05, scaleFactor); // seam overlap: ~0.6 screen px
  const drawImageB = () => {
    ctx.transform(M[0], M[1], M[2], M[3], 0, 0);
    ctx.drawImage(img, -px, -py, W, H);
  };
  ctx.save();
  ctx.translate(cx + worldTf.x * scaleFactor, groundY - worldTf.y * scaleFactor);
  ctx.rotate((worldTf.rotDeg * Math.PI) / 180);
  ctx.scale(scaleFactor, scaleFactor);
  if ((worldTf.sx ?? 1) !== 1 || (worldTf.sy ?? 1) !== 1) ctx.scale(worldTf.sx ?? 1, worldTf.sy ?? 1);

  // band limits per joint (distance along its direction)
  const bands = joints.map((j) => (j.mode === 'pin' ? [0, j.radius] : [-j.radius, j.radius]));
  const perp = (j) => ({ x: -j.dir.y, y: j.dir.x });

  // 1) rigid middle: outside every band, on the node's own side of each joint
  ctx.save();
  joints.forEach((j, k) => {
    const [a, b] = bands[k];
    if (j.side === 'child') {
      const c = { x: j.at.x + j.dir.x * b, y: j.at.y + j.dir.y * b };
      clipHalfPlane(ctx, c, j.dir, e); // keep s ≥ b
    } else {
      const c = { x: j.at.x + j.dir.x * a, y: j.at.y + j.dir.y * a };
      clipHalfPlane(ctx, c, { x: -j.dir.x, y: -j.dir.y }, e); // keep s ≤ a
    }
  });
  drawImageB();
  ctx.restore();

  // 2) rigid ends beyond each band (turned fully toward the other side of the joint)
  joints.forEach((j, k) => {
    const [a, b] = bands[k];
    const farS = j.side === 'child' ? a : b;
    const twist = jointTwist(j, j.side === 'child' ? a - 1 : b + 1);
    if (j.mode === 'pin' && j.side === 'parent') return;
    ctx.save();
    ctx.translate(j.at.x, j.at.y);
    ctx.rotate((twist * Math.PI) / 180);
    ctx.translate(-j.at.x, -j.at.y);
    const c = { x: j.at.x + j.dir.x * farS, y: j.at.y + j.dir.y * farS };
    const n = j.side === 'child' ? { x: -j.dir.x, y: -j.dir.y } : j.dir;
    clipHalfPlane(ctx, c, n, e);
    // keep away from the other joint's region
    joints.forEach((o, m) => {
      if (m === k) return;
      const [oa, ob] = bands[m];
      if (o.side === 'child') clipHalfPlane(ctx, { x: o.at.x + o.dir.x * oa, y: o.at.y + o.dir.y * oa }, o.dir, e);
      else clipHalfPlane(ctx, { x: o.at.x + o.dir.x * ob, y: o.at.y + o.dir.y * ob }, { x: -o.dir.x, y: -o.dir.y }, e);
    });
    drawImageB();
    ctx.restore();
  });

  // 3) the bands: a small grid across each band (cells ~ square, only where the sprite is), every
  //    cell mapped by two affine triangles onto its deformed corners
  const corners = [{ x: -px, y: -py }, { x: W - px, y: -py }, { x: W - px, y: H - py }, { x: -px, y: H - py }].map((c) => ({
    x: M[0] * c.x + M[2] * c.y,
    y: M[1] * c.x + M[3] * c.y,
  }));
  joints.forEach((j, k) => {
    const [a, b] = bands[k];
    if (j.mode === 'pin' && j.side === 'parent') return;
    const pp = perp(j);
    // lateral extent of the sprite across this joint
    let t0 = Infinity;
    let t1 = -Infinity;
    for (const c of corners) {
      const t = (c.x - j.at.x) * pp.x + (c.y - j.at.y) * pp.y;
      t0 = Math.min(t0, t);
      t1 = Math.max(t1, t);
    }
    const N = Math.max(4, Math.min(16, Math.ceil((b - a) / 3)));
    const cell = (b - a) / N;
    const Mx = Math.max(2, Math.min(12, Math.ceil((t1 - t0) / Math.max(4, cell * 1.5))));
    const at = (sv, t) => ({ x: j.at.x + j.dir.x * sv + pp.x * t, y: j.at.y + j.dir.y * sv + pp.y * t });
    const grid = [];
    for (let i = 0; i <= N; i++) {
      const row = [];
      for (let m = 0; m <= Mx; m++) {
        const q = at(a + cell * i, t0 + ((t1 - t0) * m) / Mx);
        row.push({ q, d: deformPoint(q, joints), tx: toTex(q) });
      }
      grid.push(row);
    }
    for (let i = 0; i < N; i++) {
      for (let m = 0; m < Mx; m++) {
        const p00 = grid[i][m];
        const p01 = grid[i][m + 1];
        const p11 = grid[i + 1][m + 1];
        const p10 = grid[i + 1][m];
        drawTexTriangle(ctx, img, [p00.tx, p01.tx, p11.tx], [p00.d, p01.d, p11.d], e);
        drawTexTriangle(ctx, img, [p00.tx, p11.tx, p10.tx], [p00.d, p11.d, p10.d], e);
      }
    }
  });
  ctx.restore();
}

/** Draws the image region under source triangle `src` (texture px) onto `dst` (current space). */
function drawTexTriangle(ctx, img, src, dst, grow = 0.5) {
  const [s0, s1, s2] = src;
  const [d0, d1, d2] = dst;
  const den = s0.x * (s1.y - s2.y) + s1.x * (s2.y - s0.y) + s2.x * (s0.y - s1.y);
  if (Math.abs(den) < 1e-9) return;
  // affine A with A(s_i) = d_i
  const a = (d0.x * (s1.y - s2.y) + d1.x * (s2.y - s0.y) + d2.x * (s0.y - s1.y)) / den;
  const c = (d0.x * (s2.x - s1.x) + d1.x * (s0.x - s2.x) + d2.x * (s1.x - s0.x)) / den;
  const ex = (d0.x * (s1.x * s2.y - s2.x * s1.y) + d1.x * (s2.x * s0.y - s0.x * s2.y) + d2.x * (s0.x * s1.y - s1.x * s0.y)) / den;
  const b = (d0.y * (s1.y - s2.y) + d1.y * (s2.y - s0.y) + d2.y * (s0.y - s1.y)) / den;
  const d = (d0.y * (s2.x - s1.x) + d1.y * (s0.x - s2.x) + d2.y * (s1.x - s0.x)) / den;
  const fy = (d0.y * (s1.x * s2.y - s2.x * s1.y) + d1.y * (s2.x * s0.y - s0.x * s2.y) + d2.y * (s0.x * s1.y - s1.x * s0.y)) / den;
  const gx = (d0.x + d1.x + d2.x) / 3;
  const gy = (d0.y + d1.y + d2.y) / 3;
  const out = (p) => {
    const dx = p.x - gx;
    const dy = p.y - gy;
    const l = Math.hypot(dx, dy) || 1;
    return { x: p.x + (dx / l) * grow, y: p.y + (dy / l) * grow };
  };
  const [o0, o1, o2] = [out(d0), out(d1), out(d2)];
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(o0.x, o0.y);
  ctx.lineTo(o1.x, o1.y);
  ctx.lineTo(o2.x, o2.y);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, ex, fy);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/**
 * How a single-sprite limb is split at its joints. Limbs hanging roughly
 * downwards (the classic case) are cut along sprite rows; other limbs (a
 * spider's leg rising to a high knee, a forearm bent sideways, a wing) are cut
 * along the bisector of the two segments meeting at each joint.
 * Returns null for row cuts, else the unit normal of each cut.
 */
export function limbCutAxes(pivot, j0, j1) {
  const unit = (a, b) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy);
    return l < 1e-6 ? null : { x: dx / l, y: dy / l };
  };
  const u0 = unit(pivot, j0);
  if (!u0) return null;
  const u1 = (j1 && unit(j0, j1)) || u0;
  const down = (u) => u.y > 0 && Math.abs(u.x) <= u.y * 0.6; // within ~31° of straight down
  if (down(u0) && down(u1)) return null;
  let n0 = { x: u0.x + u1.x, y: u0.y + u1.y };
  const l0 = Math.hypot(n0.x, n0.y);
  n0 = l0 < 1e-3 ? u0 : { x: n0.x / l0, y: n0.y / l0 };
  return { n0, n1: u1 };
}

/** Clips to the half plane n·(p − c) ≥ −ov (sprite px). */
function clipHalfPlane(ctx, c, n, ov) {
  const L = 1e5;
  const bx = c.x - n.x * ov;
  const by = c.y - n.y * ov;
  const tx = -n.y;
  const ty = n.x;
  ctx.beginPath();
  ctx.moveTo(bx + tx * L, by + ty * L);
  ctx.lineTo(bx + tx * L + n.x * L, by + ty * L + n.y * L);
  ctx.lineTo(bx - tx * L + n.x * L, by - ty * L + n.y * L);
  ctx.lineTo(bx - tx * L, by - ty * L);
  ctx.closePath();
  ctx.clip();
}

/**
 * Draws a sprite bent at two internal joints. The context must map sprite
 * pixels (origin = sprite top-left). `pivot` and `joints` are sprite px;
 * `ov` rows/px of overlap are drawn past each cut so bending never cracks.
 */
export function drawJointedSprite(ctx, img, pivot, joints, midRotDeg, endRotDeg, ov = 0) {
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const j0 = joints[0];
  const j1 = joints[1];
  const axes = limbCutAxes(pivot, j0, j1);
  if (!axes) {
    const cut0 = Math.max(2, Math.min(H - 2, j0.y));
    const cut1 = j1 ? Math.max(cut0 + 2, Math.min(H - 1, j1.y)) : H;
    // Upper segment (shoulder/hip -> elbow/knee)
    ctx.drawImage(img, 0, 0, W, cut0, 0, 0, W, cut0);
    // Mid segment (elbow/knee -> wrist/ankle) rotated at j0
    ctx.save();
    ctx.translate(j0.x, j0.y);
    ctx.rotate((midRotDeg * Math.PI) / 180);
    const midH = cut1 - cut0;
    const ov0 = Math.min(ov, cut0);
    ctx.drawImage(img, 0, cut0 - ov0, W, midH + ov0, -j0.x, -ov0, W, midH + ov0);
    // End segment (foot/hand) rotated at j1
    if (j1 && cut1 < H) {
      ctx.save();
      ctx.translate(j1.x - j0.x, j1.y - j0.y);
      ctx.rotate((endRotDeg * Math.PI) / 180);
      const endH = H - cut1;
      const ov1 = Math.min(ov, midH);
      ctx.drawImage(img, 0, cut1 - ov1, W, endH + ov1, -j1.x, -ov1, W, endH + ov1);
      ctx.restore();
    }
    ctx.restore();
    return;
  }
  const { n0, n1 } = axes;
  const neg = (n) => ({ x: -n.x, y: -n.y });
  // Upper segment: everything before the first cut
  ctx.save();
  clipHalfPlane(ctx, j0, neg(n0), 0);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
  // Mid segment: past the first cut (plus overlap), before the second
  ctx.save();
  ctx.translate(j0.x, j0.y);
  ctx.rotate((midRotDeg * Math.PI) / 180);
  ctx.translate(-j0.x, -j0.y);
  ctx.save();
  clipHalfPlane(ctx, j0, n0, ov);
  if (j1) clipHalfPlane(ctx, j1, neg(n1), 0);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
  if (j1) {
    ctx.translate(j1.x, j1.y);
    ctx.rotate((endRotDeg * Math.PI) / 180);
    ctx.translate(-j1.x, -j1.y);
    clipHalfPlane(ctx, j1, n1, ov);
    ctx.drawImage(img, 0, 0);
  }
  ctx.restore();
}

/**
 * Draws a limb bent at its internal joints. `node.jointOverlap` (rows, optional)
 * draws each lower segment that many rows past its cut so bending never opens
 * a crack; 0/undefined reproduces the original behaviour exactly.
 */
export function drawBentLimbNode(ctx, cx, groundY, scaleFactor, node, worldTf, img, limbPose) {
  if (!img || !img.complete || img.naturalWidth === 0) return;
  const joints = node.joints || [];
  if (joints.length === 0 || !limbPose) {
    drawRigNode(ctx, cx, groundY, scaleFactor, { ...node, x: worldTf.x, y: worldTf.y }, img, worldTf.rotDeg, 0, 0);
    return;
  }
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const pivX = (node.pivotX ?? 0.5) * W;
  const pivY = (1 - (node.pivotY ?? 0.5)) * H;
  ctx.save();
  ctx.translate(cx + worldTf.x * scaleFactor, groundY - worldTf.y * scaleFactor);
  ctx.rotate((worldTf.rotDeg * Math.PI) / 180);
  ctx.scale(scaleFactor, scaleFactor);
  ctx.translate(-pivX, -pivY);
  drawJointedSprite(ctx, img, { x: pivX, y: pivY }, joints, limbPose.midRotDeg, limbPose.endRotDeg, Math.max(0, node.jointOverlap || 0));
  ctx.restore();
}

/**
 * Continuous 2D skinned mesh for single-sprite limbs with internal joints (elbow/wrist, knee/ankle).
 * Deforms a shared-vertex UV triangle grid around each joint using cubic smoothstep weights so
 * dark pen outlines bend smoothly with zero hard clip breaks.
 */
function buildInternalSkinJoints(node, img, limbPose, softness = 1) {
  const rawJoints = node?.joints || [];
  if (!rawJoints.length || !img || !img.complete || !(img.naturalWidth > 0)) return null;
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const px = (node.pivotX ?? 0.5) * W;
  const py = (1 - (node.pivotY ?? 0.5)) * H;
  const j0 = rawJoints[0];
  const j1 = rawJoints[1];
  const j0B = { x: j0.x - px, y: j0.y - py };
  const j1B = j1 ? { x: j1.x - px, y: j1.y - py } : null;
  const dx = j1B ? j1B.x - j0B.x : j0B.x;
  const dy = j1B ? j1B.y - j0B.y : j0B.y;
  const segLen = Math.hypot(dx, dy) || 1;
  const dir = { x: dx / segLen, y: dy / segLen };
  const baseW = Math.max(24, node.width || Math.min(W, H) * 0.45);
  const r0 = Math.max(10, Math.min(segLen * 0.44, baseW * 0.45 * softness));
  const skinJoints = [{ at: j0B, dir, angle: limbPose?.midRotDeg || 0, radius: r0 }];
  if (j1B) {
    const r1 = Math.max(8, Math.min(segLen * 0.42, baseW * 0.32 * softness));
    skinJoints.push({ at: j1B, dir, angle: limbPose?.endRotDeg || 0, radius: r1 });
  }
  return { W, H, px, py, j0B, j1B, skinJoints };
}

export function drawSkinnedLimbNode(ctx, cx, groundY, scaleFactor, node, worldTf, img, limbPose, softness = 1) {
  const built = buildInternalSkinJoints(node, img, limbPose, softness);
  if (!built || !limbPose) {
    drawRigNode(ctx, cx, groundY, scaleFactor, { ...node, x: worldTf.x, y: worldTf.y }, img, worldTf.rotDeg, 0, 0);
    return;
  }
  const { W, H, px, py, skinJoints } = built;

  ctx.save();
  ctx.translate(cx + worldTf.x * scaleFactor, groundY - worldTf.y * scaleFactor);
  ctx.rotate((worldTf.rotDeg * Math.PI) / 180);
  ctx.scale(scaleFactor, scaleFactor);
  if ((worldTf.sx ?? 1) !== 1 || (worldTf.sy ?? 1) !== 1) ctx.scale(worldTf.sx ?? 1, worldTf.sy ?? 1);

  const cols = Math.max(4, Math.min(10, Math.ceil(W / 24)));
  const rows = Math.max(10, Math.min(28, Math.ceil(H / 16)));
  const e = 0.65 / Math.max(0.05, scaleFactor);

  const grid = [];
  for (let r = 0; r <= rows; r++) {
    const ty = (H * r) / rows;
    const row = [];
    for (let c = 0; c <= cols; c++) {
      const tx = (W * c) / cols;
      const b = { x: tx - px, y: ty - py };
      row.push({ tx: { x: tx, y: ty }, d: deformInternalLimbPoint(b, skinJoints) });
    }
    grid.push(row);
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p00 = grid[r][c];
      const p01 = grid[r][c + 1];
      const p11 = grid[r + 1][c + 1];
      const p10 = grid[r + 1][c];
      drawTexTriangle(ctx, img, [p00.tx, p01.tx, p11.tx], [p00.d, p01.d, p11.d], e);
      drawTexTriangle(ctx, img, [p00.tx, p11.tx, p10.tx], [p00.d, p11.d, p10.d], e);
    }
  }
  ctx.restore();
}

/**
 * Bends the arms of a frame so each reaching hand's grip node lands on its target (rig px, y up),
 * blended by the target's weight. Returns a new frame (the input is not modified). Arms need an
 * upper-arm and a forearm segment plus a `hand_*` grip node; others keep their authored angles.
 */
export function applyReach(nodes, frame, reach, bodyDy = 0, facing = 1, root = '') {
  const gait = { ...frame.pose.gait };
  const out = { ...frame, pose: { ...frame.pose, gait } };
  for (const [arm, t] of Object.entries(reach)) {
    if (!t || !(t.w > 0)) continue;
    const side = arm.endsWith('_l') ? 'l' : 'r';
    const seg = (k) => nodes.find((n) => !n.garment && motionOf(n)?.type === 'limb' && motionOf(n).chain === 'arm' && motionOf(n).side === side && (motionOf(n).segment || 0) === k);
    const upper = seg(0);
    const mid = seg(1);
    const grip = nodes.find((n) => n.id === 'hand_' + side);
    // segmented arm (upper + forearm) or a single-sprite arm bent at its internal elbow
    const jointed = !mid && upper?.joints?.length ? upper : null;
    if (!upper || (!mid && !jointed) || !grip) continue;
    const key = side === 'l' ? 'armL' : 'armR';
    gait[key] = { ...gait[key] };
    const mu = motionOf(upper);
    const mm = motionOf(mid || upper);
    const ku = (mu.gain ?? 1) * (mu.mirror ? -1 : 1);
    const km = (mm.gain ?? 1) * (mm.mirror ? -1 : 1) * (mm.bendDir === -1 ? -1 : 1);
    let target = null;
    for (let it = 0; it < 4; it++) {
      const wm = followInternalJoints(nodes, computeNodeHierarchy(nodes, out, { simulate: false, bodyDy }), out, root);
      let elbow = mid ? wm.get(mid.id) : null;
      if (jointed) {
        const img = loadImg(root + '/' + jointed.sprite + '.png');
        if (!img || !img.naturalWidth) break;
        const j0 = jointed.joints[0];
        elbow = spritePointToWorld(jointed, wm.get(jointed.id), limbPoseFor(jointed, out), j0.x, j0.y, img.naturalHeight);
      }
      const chain = { shoulder: wm.get(upper.id), elbow, grip: wm.get(grip.id) };
      if (!chain.shoulder || !chain.elbow || !chain.grip) break;
      if (!target) {
        const head = t.rel === 'head' ? wm.get('head') : null;
        if (t.rel === 'head' && !head) break;
        target = blendTarget(chain.grip, head ? { x: head.x + t.x, y: head.y + t.y } : t, t.w);
      }
      if (Math.hypot(chain.grip.x - target.x, chain.grip.y - target.y) < 0.5) break;
      const sol = solveReach(chain, target, facing);
      gait[key].upperRotDeg = (gait[key].upperRotDeg || 0) + sol.dUpper / ku;
      gait[key].midRotDeg = (gait[key].midRotDeg || 0) + sol.dMid / km;
    }
  }
  return out;
}

/**
 * Renders one sampled choreography frame.
 * opts: { puppet, itemDef, weaponHand, useEmptyFace, showGuides, cx, groundY,
 *         scaleFactor, clear, overlay(ctx, info) }
 */
export function renderPuppetFrame(ctx, frame, opts) {
  const puppet = opts.puppet;
  const rigSpec = rigOf(puppet);
  const root = rigSpec?.spriteRoot || (puppet ? puppet.spriteRoot : 'Characters/mortimer/rig');
  const side = opts.forceSide || (frame.pose.paperFlip.showingBack ? 'back' : 'front');
  const itemDef = opts.itemDef || null;
  const itemId = itemDef?.id || '';
  const weaponHand = opts.weaponHand || 'right_hand';
  const useEmpty = opts.useEmptyFace !== false;
  const canvas = ctx.canvas;
  const cx = opts.cx ?? 400;
  const groundY = opts.groundY ?? 430;

  if (opts.clear !== false) ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (opts.showGuides) {
    ctx.strokeStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(cx, 20);
    ctx.lineTo(cx, canvas.height - 20);
    ctx.moveTo(cx - 300, groundY);
    ctx.lineTo(cx + 300, groundY);
    ctx.stroke();
  }

  ctx.save();
  const rs = frame.pose.rootScale || { x: 1, y: 1 };
  const jumpY = -(frame.pose.jumpHeight || 0);
  ctx.translate(cx, groundY + jumpY);
  ctx.scale(frame.pose.paperFlip.scaleX * rs.x, frame.pose.paperFlip.scaleY * rs.y);
  ctx.translate(-cx, -groundY);

  const p = frame.pose.parts;
  let worldMap = null;
  let drawnNodes = [];
  /** Held items as drawn (canvas px before the frame's flip): for handles and the grip editor. */
  const drawnItems = [];
  const scaleFactor = opts.scaleFactor ?? 0.52;

  if (rigSpec && rigSpec.views && rigSpec.views[side]) {
    const baseNodes = rigSpec.views[side].nodes;
    const layerOrder = puppet?.layerOrder?.[side] || null;
    const layered = (opts.garments && opts.garments.length) || (opts.hiddenLayers && opts.hiddenLayers.size);
    let nodes = layered
      ? composeViewNodes(baseNodes, opts.garments || [], side, { hidden: opts.hiddenLayers || [], order: layerOrder }).nodes
      : [...baseNodes].sort((a, b) => (a.order || 0) - (b.order || 0));
    // limb depth of this frame: the clip's depths and the rig's limb rules (an arm that stays in front,
    // swings in front / behind while walking, the front leg …) — engine/clips.ts resolveLimbDepths
    const limbRules = rigSpec.views[side].limbDepth || null;
    const clipPose0 = frame.pose.clip || null;
    const limbDepth = opts.limbDepth || resolveLimbDepths({
      rules: limbRules,
      clip: clipPose0,
      swing: clipPose0 ? clipPose0.swing : limbRules ? walkSwing(baseNodes, frame, rigSpec.motion?.facing === -1 ? -1 : 1) : null,
      view: side,
    });
    if (limbDepth && Object.values(limbDepth).some((d) => d && d !== 'rig')) {
      nodes = sortForDraw(layered ? nodes : [...baseNodes], { depth: limbDepth, fromSegment: opts.depthFromSegment });
    }
    drawnNodes = nodes;
    // Held items (engine/held.ts): clips draw each item with its hand, so it follows the arm's
    // depth — `grip` between the hand and its finger overlay (the fist closes around the handle),
    // `over` the hand, `under` it. Procedural presets draw the item on top, as before.
    const mainSide = weaponHand === 'left_hand' ? 'l' : 'r';
    const holds = [];
    if (itemDef) holds.push({ def: itemDef, side: mainSide, which: 'main' });
    if (opts.offhandDef) holds.push({ def: opts.offhandDef, side: mainSide === 'r' ? 'l' : 'r', which: 'off' });
    const clipPose = frame.pose.clip || null;
    for (const h of holds) {
      h.view = heldViewOf(h.def, side);
      h.drawn = false;
      h.after = null;
      h.before = null;
      if (!clipPose) continue;
      // the hand's part of the arm: forearm + hand (+ their clothes), or the whole arm when it is one
      // sprite — the item goes just after it (grip / over) or just before it (under)
      const segOf = (n) => {
        const m = motionOf(n.bone ? baseNodes.find((b) => b.id === n.bone) || n : n);
        return m?.type === 'limb' && m.chain === 'arm' && m.side === h.side ? m.segment || 0 : -1;
      };
      const armNodes = nodes.filter((n) => n.sprite && !n.overItem && segOf(n) >= 0);
      const from = armNodes.some((n) => segOf(n) >= 1) ? 1 : 0;
      for (const n of armNodes) {
        if (segOf(n) < from) continue;
        h.after = n;
        if (!h.before) h.before = n;
      }
      const pose = clipPose.hands?.['arm_' + h.side] || 'auto';
      h.overlays = h.view.layer === 'grip' && pose !== 'open' ? nodes.filter((n) => n.sprite && n.overItem === h.side) : [];
    }
    // a prop standing between the body and the hands in front of it (a chest being opened)
    let betweenDrawn = !opts.between;
    const depthOpts = limbDepth ? { depth: limbDepth, fromSegment: opts.depthFromSegment } : null;
    const drawBetween = () => {
      if (betweenDrawn) return;
      betweenDrawn = true;
      ctx.save();
      opts.between(ctx);
      ctx.restore();
    };
    const byId = new Map(baseNodes.map((n) => [n.id, n]));
    const phys = opts.physics || null;
    if (phys) {
      const dtRaw = phys.lastT == null ? 1 / 30 : frame.t - phys.lastT;
      phys.dt = dtRaw === 0 ? 0 : dtRaw < 0 || dtRaw > 0.25 ? 1 / 30 : dtRaw;
      phys.lastT = frame.t;
      if (phys.side !== side) {
        phys.nodes = new Map();
        phys.side = side;
      }
      phys.nodes ||= new Map();
    }
    let bodyDy = 0;
    if ((frame.pose.state === 'Walk' || frame.pose.clip) && frame.pose.gait?.grounded) {
      const probe = computeNodeHierarchy(nodes, frame, { physics: phys, simulate: false });
      const lift = groundLift(nodes, frame, probe, root);
      // no legs to plant (skirt, tail, floating): a gentle walking bob instead
      const rigH = rigSpec.height || 550;
      bodyDy = lift ?? (frame.pose.gait.bob01 || 0) * rigH * (frame.pose.gait.style === 'run' ? 0.035 : 0.014);
      const legLen = Math.max(0, ...nodes.filter((n) => motionOf(n)?.chain === 'leg' && (motionOf(n)?.segment || 0) === 0).map((n) => n.length || 0));
      bodyDy += (frame.pose.gait.flight || 0) * legLen * 2;
    }
    if (frame.pose.clip) bodyDy += frame.pose.clip.air || 0;
    // reach targets: bend the arms (two-bone IK) so the hands land on the prop / the floor
    const reach = frame.pose.clip?.reach;
    if (reach && Object.keys(reach).length) frame = applyReach(nodes, frame, reach, bodyDy, rigSpec.motion?.facing === -1 ? -1 : 1, root);
    worldMap = followInternalJoints(nodes, computeNodeHierarchy(nodes, frame, { physics: phys, bodyDy }), frame, root);
    const gait = frame.pose.gait;
    // soft joints: on when the rig asks for them (rig.skin), unless the caller turns them off
    const softness = opts.softJoints === false ? 0 : typeof opts.softJoints === 'number' ? opts.softJoints : rigSpec.skin ? (typeof rigSpec.skin === 'number' ? rigSpec.skin : 1) : 0;

    const rigFacing = rigSpec.motion?.facing === -1 ? -1 : 1;
    function drawHeldItem(h) {
      h.drawn = true;
      const handId = 'hand_' + h.side;
      const handTf = worldMap.get(handId) || { x: 160, y: 220, rotDeg: 0 };
      const v = h.view;
      const itemImg = loadImg(v.sprite + '.png');
      if (!itemImg || !itemImg.complete || !(itemImg.naturalWidth > 0)) return;
      const rigPxH = rigSpec.height || 620;
      const puppetWorldH = puppet?.size?.height || 2.2;
      const ppu = rigPxH / puppetWorldH;
      const iScale = (v.height * ppu * scaleFactor) / itemImg.naturalHeight;
      const gripX = v.grip ? v.grip[0] * iScale : (itemImg.naturalWidth * iScale) / 2;
      const gripY = v.grip ? v.grip[1] * iScale : (itemImg.naturalHeight * iScale) / 2;
      let rot;
      let flipX = false;
      if (clipPose && clipPose.itemFrame === 'hand') {
        const deg = (h.which === 'main' ? clipPose.itemDeg : clipPose.offItemDeg) + (v.angle || 0);
        const r = itemSpriteRotation({ handRotDeg: handTf.rotDeg, gripAxis: gripAxisOf(baseNodes, h.side), itemAxis: v.axis, itemDeg: deg, facing: rigFacing });
        rot = r.rotDeg;
        flipX = r.flipX;
      } else {
        const legacy = h.which === 'main' ? p.heldWeapon.rotationDeg : (clipPose?.offItemDeg || 0) * rigFacing;
        rot = handTf.rotDeg + legacy;
      }
      ctx.save();
      ctx.translate(cx + handTf.x * scaleFactor, groundY - handTf.y * scaleFactor);
      ctx.rotate((rot * Math.PI) / 180);
      if (flipX) ctx.scale(-1, 1);
      ctx.drawImage(itemImg, -gripX, -gripY, itemImg.naturalWidth * iScale, itemImg.naturalHeight * iScale);
      ctx.restore();
      drawnItems.push({
        which: h.which, side: h.side, id: h.def.id, x: cx + handTf.x * scaleFactor, y: groundY - handTf.y * scaleFactor, rotDeg: rot, flipX,
        scale: iScale, grip: [gripX / iScale, gripY / iScale], w: itemImg.naturalWidth, h: itemImg.naturalHeight, axis: v.axis, layer: v.layer,
      });
    }
    function drawSpriteNode(node) {
      let wtf = worldMap.get(node.id) || { x: node.x, y: node.y, rotDeg: 0 };

      // Stiff distal gear (boots on leg_l/r, gloves/bracers on arm_l/r): pin to the soft-joint
      // deformed ankle/wrist (distal joint j1) position + rotation so they move smoothly as knees/elbows bend.
      if (node.garment && node.stiff && (node.layer === 'shoes' || node.layer === 'gloves') && node.bone) {
        const parentBone = byId.get(node.bone);
        const parentWtf = parentBone ? worldMap.get(parentBone.id) : null;
        const parentImg = parentBone?.sprite ? loadImg(root + '/' + parentBone.sprite + '.png') : null;
        if (parentBone && parentWtf && parentBone.joints && parentBone.joints.length >= 2 && parentImg && parentImg.complete && parentImg.naturalWidth > 0) {
          let pPose = null;
          if (parentBone.motion) pPose = limbPoseFor(parentBone, frame);
          else if (frame.pose.state === 'Walk') {
            if (parentBone.id === 'leg_l') pPose = gait.legL;
            else if (parentBone.id === 'leg_r') pPose = gait.legR;
            else if (parentBone.id === 'arm_l') pPose = gait.armL;
            else if (parentBone.id === 'arm_r') pPose = gait.armR;
          }
          if (opts.limbPoses && opts.limbPoses[parentBone.id]) pPose = opts.limbPoses[parentBone.id];
          const built = buildInternalSkinJoints(parentBone, parentImg, pPose, softness || 1);
          if (built?.j1B) {
            // Optional user offset `at` (stored on node.x/y relative to parentBone.x/y when parented to parentBone)
            const extraX = node.parent === parentBone.id ? (node.x - parentBone.x) : 0;
            const extraY = node.parent === parentBone.id ? -(node.y - parentBone.y) : 0;
            const localPt = { x: built.j1B.x + extraX, y: built.j1B.y + extraY };
            const def = deformInternalLimbTransform(localPt, built.skinJoints);
            const r = (parentWtf.rotDeg * Math.PI) / 180;
            const cs = Math.cos(r);
            const sn = Math.sin(r);
            const wx = def.x * cs - def.y * sn;
            const wy = def.x * sn + def.y * cs;
            wtf = {
              ...parentWtf,
              x: parentWtf.x + wx,
              y: parentWtf.y - wy,
              rotDeg: parentWtf.rotDeg + def.rotDeg,
            };
          }
        }
      }

      let spriteName = node.sprite;
      if (node.id === 'head' && side === 'front' && useEmpty && (puppet?.face?.headSprite || puppet?.features || node.facelessSprite)) {
        spriteName = node.facelessSprite || spriteName;
      }
      if (itemDef && node.holdSprite && ((weaponHand === 'right_hand' && node.id === 'arm_r') || (weaponHand === 'left_hand' && node.id === 'arm_l'))) {
        spriteName = node.holdSprite;
      }
      const partImg = loadImg(node.spritePath ? node.spritePath + '.png' : root + '/' + spriteName + '.png');
      // garment clone on a bent single-sprite limb: move the bone's joints onto the garment sprite
      let drawNode = node;
      if (node.garment && node.joints && node.joints.length && partImg && partImg.naturalWidth) {
        const bone = byId.get(node.bone);
        const boneImg = bone?.sprite ? loadImg(root + '/' + bone.sprite + '.png') : null;
        if (boneImg && boneImg.naturalWidth) {
          const bpx = (node.bonePivot?.pivotX ?? 0.5) * boneImg.naturalWidth;
          const bpy = (1 - (node.bonePivot?.pivotY ?? 0.5)) * boneImg.naturalHeight;
          const gpx = (node.pivotX ?? 0.5) * partImg.naturalWidth;
          const gpy = (1 - (node.pivotY ?? 0.5)) * partImg.naturalHeight;
          drawNode = { ...node, joints: node.joints.map((j) => ({ ...j, x: j.x - bpx + gpx, y: j.y - bpy + gpy })) };
        }
      }

      let limbPose = null;
      if (node.motion) {
        // imported rigs: any limb-driven node with internal joints bends
        if (node.joints && node.joints.length) limbPose = limbPoseFor(node, frame);
      } else if (frame.pose.state === 'Walk') {
        if (node.id === 'leg_l') limbPose = gait.legL;
        else if (node.id === 'leg_r') limbPose = gait.legR;
        else if (node.id === 'arm_l') limbPose = gait.armL;
        else if (node.id === 'arm_r') limbPose = gait.armR;
      }
      if (opts.limbPoses && opts.limbPoses[node.id]) limbPose = opts.limbPoses[node.id];

      const glow = opts.highlight && opts.highlight === node.id;
      if (glow) {
        ctx.save();
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 18;
      }
      const dim = opts.dimLayers && node.layer && opts.dimLayers.has(node.layer);
      if (dim) {
        ctx.save();
        ctx.globalAlpha *= 0.25;
      }
      const skin = softness > 0 && !drawNode.stiff && !(drawNode.joints && drawNode.joints.length) ? skinJointsFor(drawNode, nodes, worldMap, { softness }) : [];
      if (limbPose && drawNode.joints && drawNode.joints.length > 0) {
        if (softness > 0 && !drawNode.stiff) {
          drawSkinnedLimbNode(ctx, cx, groundY, scaleFactor, drawNode, wtf, partImg, limbPose, softness);
        } else {
          drawBentLimbNode(ctx, cx, groundY, scaleFactor, drawNode, wtf, partImg, limbPose);
        }
      } else if (skin.length && skin.some((j) => Math.abs(j.angle) > 0.05)) {
        drawSkinnedNode(ctx, cx, groundY, scaleFactor, drawNode, wtf, partImg, skin);
      } else {
        drawRigNode(ctx, cx, groundY, scaleFactor, { ...drawNode, x: wtf.x, y: wtf.y }, partImg, wtf.rotDeg, 0, 0, wtf.sx ?? 1, wtf.sy ?? 1);
      }
      if (dim) ctx.restore();
      if (glow) ctx.restore();

      // Feature face (eyes / brows / nose / mouth sets) over the faceless front head
      if (node.id === 'head' && side === 'front' && useEmpty && puppet?.features && partImg && partImg.complete && partImg.naturalWidth > 0) {
        drawFeatureFace(ctx, frame, puppet, opts.faceSets || [], node, wtf, partImg, cx, groundY, scaleFactor, opts);
      }

      // Unity FaceDefinition slots/layers over the front head (inheritance + blink + glance + motion)
      if (node.id === 'head' && side === 'front' && useEmpty && puppet?.face && !puppet?.features && partImg && partImg.complete && partImg.naturalWidth > 0) {
        const resolvedLayers = frame.pose.face?.layers || {};
        ctx.save();
        ctx.translate(cx + wtf.x * scaleFactor, groundY - wtf.y * scaleFactor);
        ctx.rotate((wtf.rotDeg * Math.PI) / 180);
        const hw = partImg.naturalWidth * scaleFactor;
        const hh = partImg.naturalHeight * scaleFactor;
        const headLeft = -(node.pivotX ?? 0.5) * hw;
        const headTop = -(1 - (node.pivotY ?? 0.5)) * hh;
        const pScale = (puppet.face.partScale ?? 1) * scaleFactor;
        const glanceX = frame.pose.face?.glanceOffset?.x || 0;
        for (const slot of puppet.face.slots || []) {
          const layerSpec = resolvedLayers[slot.id];
          if (!layerSpec || !layerSpec.sprite) continue;
          const sp = layerSpec.sprite;
          const fPath = sp.startsWith('/') ? sp.slice(1) + '.png' : puppet.spriteRoot + '/' + sp + '.png';
          const fImg = loadImg(fPath);
          if (fImg && fImg.complete && fImg.naturalWidth > 0) {
            let mScale = 1;
            let mBobY = 0;
            if (layerSpec.motion === 'pulse') {
              mScale = 1 + Math.sin(frame.t * (layerSpec.motionSpeed || 10)) * (layerSpec.motionAmount || 0.2);
            } else if (layerSpec.motion === 'bob') {
              mBobY = Math.sin(frame.t * (layerSpec.motionSpeed || 6)) * (layerSpec.motionAmount || 1.5);
            }
            const baseScale = layerSpec.worldScale ? layerSpec.worldScale * scaleFactor * 0.35 : pScale;
            const lw = fImg.naturalWidth * baseScale * (layerSpec.scale || 1) * mScale;
            const lh = fImg.naturalHeight * baseScale * (layerSpec.scale || 1) * mScale;
            const lookPx = (slot.look || 0) * glanceX * scaleFactor;
            ctx.drawImage(fImg, headLeft + slot.x * scaleFactor + lookPx - lw / 2, headTop + slot.y * scaleFactor + mBobY - lh / 2, lw, lh);
          }
        }
        ctx.restore();
      }
    }

    for (const node of nodes) {
      if (!node.sprite || node.overItem) continue;
      if (!betweenDrawn && depthOpts && node.band !== 'front') {
        // hands coming in front of the body go over the prop (legs stepping forward don't)
        const bm = motionOf(node.bone ? byId.get(node.bone) || node : node);
        const md = bm?.chain === 'arm' ? movedDepthOf(node, nodes, depthOpts) : null;
        if (md === 'front' || md === 'face') drawBetween();
      }
      if (!betweenDrawn && node.band === 'front') drawBetween();
      for (const h of holds) if (!h.drawn && h.before === node && h.view.layer === 'under') drawHeldItem(h);
      // a bare part a worn garment replaces is not drawn (held items around it still are)
      if (!(opts.hiddenParts && opts.hiddenParts.has(node.id)) && !node.replacedBy) drawSpriteNode(node);
      for (const h of holds) {
        if (h.drawn || h.after !== node || h.view.layer === 'under') continue;
        drawHeldItem(h);
        // the fingers close over the handle: the hand's (and glove's) finger overlays on top
        for (const o of h.overlays) if (!(opts.hiddenParts && opts.hiddenParts.has(o.id)) && !o.replacedBy) drawSpriteNode(o);
      }
    }

    drawBetween();
    for (const h of holds) if (!h.drawn) drawHeldItem(h);
  } else {
    const cy = 320;
    const legLeftPose = { ...p.legs, x: p.legs.x - 12, y: p.legs.y + 34 };
    const legRightPose = { ...p.legs, x: p.legs.x + 12, y: p.legs.y + 34, rotationDeg: -p.legs.rotationDeg };
    drawSpriteOrBox(ctx, cx, cy, p.offArm, loadImg(root + '/' + side + '_left_arm.png'), 68, 16, 44, '#94a3b8');
    drawSpriteOrBox(ctx, cx, cy, legLeftPose, loadImg(root + '/' + side + '_left_leg.png'), 64, 18, 44, '#475569');
    drawSpriteOrBox(ctx, cx, cy, legRightPose, loadImg(root + '/' + side + '_right_leg.png'), 64, 18, 44, '#64748b');
    drawSpriteOrBox(ctx, cx, cy, p.torso, loadImg(root + '/' + side + '_torso.png'), 90, 44, 58, '#cbd5e1');
    drawSpriteOrBox(ctx, cx, cy, p.head, loadImg(root + '/' + side + '_head.png'), 82, 42, 42, '#fde68a');
    drawSpriteOrBox(ctx, cx, cy, p.leadArm, loadImg(root + '/' + side + '_right_arm.png'), 68, 16, 44, '#e2e8f0');
    if (itemId) {
      drawSpriteOrBox(ctx, cx, cy, p.heldWeapon, loadImg('Items/' + itemId + '/' + side + '.png'), 68, 14, 54, '#38bdf8');
    }
  }

  if (opts.overlay && worldMap) opts.overlay(ctx, { worldMap, nodes: drawnNodes, cx, groundY, scaleFactor, side, items: drawnItems });
  ctx.restore();
  return { root, side, worldMap, items: drawnItems };
}

/**
 * Draws a feature face (docs/puppets/face.md) on the head sprite: every quad from
 * layoutFeatureFace() is placed in head-sprite pixels, then mapped through the head's transform.
 */
export function drawFeatureFace(ctx, frame, puppet, faceSets, node, wtf, headImg, cx, groundY, scaleFactor, opts = {}) {
  const face = frame.pose.face || {};
  const expression = opts.forceExpression || face.stateName || 'idle';
  const quads = layoutFeatureFace(puppet.features, faceSets, { w: headImg.naturalWidth, h: headImg.naturalHeight }, expression, {
    blinking: !opts.forceExpression && !!face.isBlinking,
    hidden: opts.hiddenFeatures || [],
  });
  ctx.save();
  ctx.translate(cx + wtf.x * scaleFactor, groundY - wtf.y * scaleFactor);
  ctx.rotate((wtf.rotDeg * Math.PI) / 180);
  ctx.scale(scaleFactor, scaleFactor);
  ctx.translate(-(node.pivotX ?? 0.5) * headImg.naturalWidth, -(1 - (node.pivotY ?? 0.5)) * headImg.naturalHeight);
  const glance = (face.glanceOffset?.x || 0) * headImg.naturalWidth * 0.01;
  for (const q of quads) {
    const img = loadImg(q.sprite + '.png');
    if (!img || !img.complete || !img.naturalWidth) continue;
    ctx.save();
    ctx.translate(q.cx + (q.feature === 'eyes' ? glance : 0), q.cy);
    if (q.rotation) ctx.rotate((q.rotation * Math.PI) / 180);
    if (q.flipX) ctx.scale(-1, 1);
    ctx.drawImage(img, -q.w / 2, -q.h / 2, q.w, q.h);
    if (opts.faceGuides && opts.faceGuides.has(q.feature)) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2 / scaleFactor;
      ctx.setLineDash([6 / scaleFactor, 4 / scaleFactor]);
      ctx.strokeRect(-q.w / 2, -q.h / 2, q.w, q.h);
    }
    ctx.restore();
  }
  ctx.restore();
}

/**
 * A hand-made pose frame (no server sampling) for stress-testing joints:
 * rotations in degrees for arm_l, arm_r, legs, head, torso, optional elbow bend.
 */
export function makePoseFrame({ armL = 0, armR = 0, legs = 0, head = 0, torso = 0, elbow = 0, knee = 0, back = false, t = 0 } = {}) {
  const zero = { upperRotDeg: 0, upperStretch: 0, midRotDeg: 0, midStretch: 0, endRotDeg: 0 };
  const part = (rotationDeg = 0) => ({ x: 0, y: 0, rotationDeg, scaleX: 1, scaleY: 1 });
  return {
    t,
    pose: {
      state: 'Idle',
      stateTime: t,
      facing: 1,
      jumpHeight: 0,
      rootScale: { x: 1, y: 1 },
      paperFlip: { active: false, progress: 1, scaleX: 1, scaleY: 1, facing: 1, showingBack: back },
      gait: { bodyOffsetX: 0, bodyOffsetY: 0, bodyRotDeg: 0, torsoRotDeg: 0, headRotDeg: 0, groundLiftPx: 0, bouncePx: 0, legL: zero, legR: zero, armL: zero, armR: zero },
      parts: {
        torso: part(torso), head: part(head), hat: part(), cape: part(),
        leadArm: part(armR), offArm: part(armL), heldWeapon: part(), legs: part(legs),
      },
      face: { stateName: 'idle', headShakeOffset: 0, headTilt: 0, glanceOffset: { x: 0, y: 0 }, layers: {} },
    },
    limbPoses: elbow || knee
      ? {
          arm_l: { ...zero, midRotDeg: elbow }, arm_r: { ...zero, midRotDeg: -elbow },
          leg_l: { ...zero, midRotDeg: -knee }, leg_r: { ...zero, midRotDeg: knee },
        }
      : null,
  };
}
