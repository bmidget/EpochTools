// Shared puppet renderer for the Rig Tester and the Sprite-from-Image preview.
// Ported from the original inline Puppet Maker script; parameterised instead of
// reading DOM controls, so both tools draw puppets exactly the same way.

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
  return Promise.all(
    images.filter(Boolean).map((img) =>
      img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; })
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
  if (frame.pose.state === 'Walk' && g) {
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

/** Vertical lift that puts the lowest foot of a walking puppet exactly on the ground. */
function groundLift(nodes, frame, world, root) {
  let lowest = Infinity;
  for (const n of nodes) {
    const m = motionOf(n);
    if (!m || m.type !== 'limb' || m.chain !== 'leg') continue;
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
  const w = img.naturalWidth * scaleFactor;
  const h = img.naturalHeight * scaleFactor;
  const ax = (node.pivotX ?? 0.5) * w;
  const ay = (1 - (node.pivotY ?? 0.5)) * h;
  ctx.drawImage(img, -ax, -ay, w, h);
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
  const scaleFactor = opts.scaleFactor ?? 0.52;

  if (rigSpec && rigSpec.views && rigSpec.views[side]) {
    const nodes = [...rigSpec.views[side].nodes].sort((a, b) => (a.order || 0) - (b.order || 0));
    drawnNodes = nodes;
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
    if (frame.pose.state === 'Walk' && frame.pose.gait?.grounded) {
      const probe = computeNodeHierarchy(nodes, frame, { physics: phys, simulate: false });
      const lift = groundLift(nodes, frame, probe, root);
      // no legs to plant (skirt, tail, floating): a gentle walking bob instead
      const rigH = rigSpec.height || 550;
      bodyDy = lift ?? (frame.pose.gait.bob01 || 0) * rigH * (frame.pose.gait.style === 'run' ? 0.035 : 0.014);
      const legLen = Math.max(0, ...nodes.filter((n) => motionOf(n)?.chain === 'leg' && (motionOf(n)?.segment || 0) === 0).map((n) => n.length || 0));
      bodyDy += (frame.pose.gait.flight || 0) * legLen * 2;
    }
    worldMap = computeNodeHierarchy(nodes, frame, { physics: phys, bodyDy });
    const gait = frame.pose.gait;

    for (const node of nodes) {
      if (!node.sprite) continue;
      if (opts.hiddenParts && opts.hiddenParts.has(node.id)) continue;
      const wtf = worldMap.get(node.id) || { x: node.x, y: node.y, rotDeg: 0 };

      let spriteName = node.sprite;
      if (node.id === 'head' && side === 'front' && useEmpty && (puppet?.face?.headSprite || node.facelessSprite)) {
        spriteName = node.facelessSprite || spriteName;
      }
      if (itemDef && node.holdSprite && ((weaponHand === 'right_hand' && node.id === 'arm_r') || (weaponHand === 'left_hand' && node.id === 'arm_l'))) {
        spriteName = node.holdSprite;
      }
      const partImg = loadImg(root + '/' + spriteName + '.png');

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
      if (limbPose && node.joints && node.joints.length > 0) {
        drawBentLimbNode(ctx, cx, groundY, scaleFactor, node, wtf, partImg, limbPose);
      } else {
        drawRigNode(ctx, cx, groundY, scaleFactor, { ...node, x: wtf.x, y: wtf.y }, partImg, wtf.rotDeg, 0, 0, wtf.sx ?? 1, wtf.sy ?? 1);
      }
      if (glow) ctx.restore();

      // Unity FaceDefinition slots/layers over the front head (inheritance + blink + glance + motion)
      if (node.id === 'head' && side === 'front' && useEmpty && puppet?.face && partImg && partImg.complete && partImg.naturalWidth > 0) {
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

    if (itemDef) {
      const handId = weaponHand === 'left_hand' ? 'hand_l' : 'hand_r';
      const handTf = worldMap.get(handId) || { x: 160, y: 220, rotDeg: 0 };
      const viewCfg = itemDef.held?.views?.[side] || itemDef.held?.views?.front;
      const itemImg = loadImg((viewCfg?.sprite || ('Items/' + itemDef.id + '/' + side)) + '.png');
      if (itemImg && itemImg.complete && itemImg.naturalWidth > 0) {
        const rigPxH = rigSpec.height || 620;
        const puppetWorldH = puppet?.size?.height || 2.2;
        const ppu = rigPxH / puppetWorldH;
        const targetItemPx = (itemDef.held?.height || 0.7) * ppu * scaleFactor;
        const iScale = targetItemPx / itemImg.naturalHeight;
        const gripX = viewCfg?.grip ? viewCfg.grip[0] * iScale : (itemImg.naturalWidth * iScale) / 2;
        const gripY = viewCfg?.grip ? viewCfg.grip[1] * iScale : (itemImg.naturalHeight * iScale) / 2;
        ctx.save();
        ctx.translate(cx + handTf.x * scaleFactor, groundY - handTf.y * scaleFactor);
        ctx.rotate(((handTf.rotDeg + p.heldWeapon.rotationDeg) * Math.PI) / 180);
        ctx.drawImage(itemImg, -gripX, -gripY, itemImg.naturalWidth * iScale, itemImg.naturalHeight * iScale);
        ctx.restore();
      }
    }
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

  if (opts.overlay && worldMap) opts.overlay(ctx, { worldMap, nodes: drawnNodes, cx, groundY, scaleFactor, side });
  ctx.restore();
  return { root, side, worldMap };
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
