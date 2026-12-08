// A clip "scene": the puppet posed by a clip (or at rest) with the clip's prop and held items,
// drawn exactly like the Animations step shows it. Shared by the studio (sections/animate.js, the
// live previews) and Node scripts / tests (scripts/render-puppet.ts through a software canvas).
import { renderPuppetFrame } from './renderer.js';
import { Player, clipFrameAt, restFrameFor, artFacing } from './playback.js';
import { drawProp, propPlacement } from './props.js';
import { clipTiming, markerTime } from '../src/engine/clips.ts';

/** The prop a clip needs (first prop of its kind). */
export function propForClip(clip, props = []) {
  const kind = clip?.requires?.prop;
  return kind ? props.find((p) => p.kind === kind) || null : null;
}

/**
 * Is the main (or off-hand) item shown at time t? `grab` / `release` markers toggle it; markers with
 * `value: "offhand"` toggle the off-hand item instead.
 */
export function itemVisibleAt(clip, t, which = 'main') {
  if (!clip) return true;
  let shown = (which === 'offhand' ? clip.offhandStart : clip.itemStart) !== 'hidden';
  const timing = clipTiming(clip);
  const events = (clip.markers || [])
    .filter((m) => (m.type === 'grab' || m.type === 'release') && (which === 'offhand') === (m.value === 'offhand'))
    .map((m) => ({ m, at: markerTime(clip, m, timing) }))
    .sort((a, b) => a.at - b.at);
  for (const e of events) if (e.at <= t + 1e-6) shown = e.m.type === 'grab';
  return shown;
}

/**
 * Draws a clip scene.
 * opts: { puppet, clip|null, t, view ('front'|'back'|'auto'), garments, faceSets, props, prop?, item?, offhand?,
 *         itemVisible?, offhandVisible?, frame? (a player frame to use instead of sampling), width, height,
 *         cx?, groundY?, scaleFactor?, settle? (simulate springs up to t), physics?, overlay?, hiddenLayers?,
 *         alpha?, extra? (more renderPuppetFrame options) }
 * Returns { frame, place, scaleFactor, cx, groundY, info } (info = the renderer's result).
 */
export function drawClipScene(ctx, opts) {
  const { puppet, clip = null } = opts;
  const rigH = puppet?.rig?.height || 550;
  const W = opts.width ?? ctx.canvas.width;
  const H = opts.height ?? ctx.canvas.height;
  const sf = opts.scaleFactor ?? (H * 0.7) / rigH;
  const cx = opts.cx ?? W * (clip?.requires?.prop ? 0.42 : 0.5);
  const groundY = opts.groundY ?? H * 0.9;
  const view = opts.view && opts.view !== 'auto' ? opts.view : null;
  const prop = opts.prop !== undefined ? opts.prop : propForClip(clip, opts.props || []);
  let frame = opts.frame || null;
  if (!frame) {
    if (!clip) frame = restFrameFor(puppet, { back: view === 'back' });
    else if (opts.settle) {
      const player = new Player(puppet, { kind: 'clip', clip }, { view: view || 'auto', prop });
      frame = player.seek(opts.t ?? 0).frame;
    } else frame = clipFrameAt(puppet, clip, opts.t ?? 0, { view: view || 'auto', prop }).frame;
  }
  const place = prop ? propPlacement(clip, puppet, cx, groundY, sf, artFacing(puppet)) : null;
  const propOpen = frame.pose.clip?.prop ?? 0;
  if (prop && prop.layer === 'behind') drawProp(ctx, prop, propOpen, place);
  const t = opts.t ?? 0;
  const showMain = opts.item && (opts.itemVisible ?? itemVisibleAt(clip, t, 'main'));
  const showOff = opts.offhand && (opts.offhandVisible ?? itemVisibleAt(clip, t, 'offhand'));
  const mainHand = clip?.hand === 'l' ? 'left_hand' : 'right_hand';
  if (opts.alpha != null) {
    ctx.save();
    ctx.globalAlpha = opts.alpha;
  }
  const info = renderPuppetFrame(ctx, frame, {
    puppet,
    clear: false,
    cx,
    groundY,
    scaleFactor: sf,
    garments: opts.garments || [],
    hiddenLayers: opts.hiddenLayers,
    faceSets: opts.faceSets || [],
    forceSide: view,
    physics: opts.physics || null,
    itemDef: showMain ? { id: opts.item.id, held: opts.item.held, grip: opts.item.grip } : null,
    offhandDef: showOff ? { id: opts.offhand.id, held: opts.offhand.held, grip: opts.offhand.grip } : null,
    weaponHand: mainHand,
    overlay: opts.overlay || null,
    between: prop && prop.layer === 'between' ? (c2) => drawProp(c2, prop, propOpen, place) : null,
    ...(opts.extra || {}),
  });
  if (opts.alpha != null) ctx.restore();
  if (prop && prop.layer === 'front') drawProp(ctx, prop, propOpen, place);
  return { frame, place, scaleFactor: sf, cx, groundY, info };
}
