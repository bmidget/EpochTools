// Client-side animation playback: procedural presets (the rig's state machine) and authored
// clips (stops & holds) both produce renderer frames from the same tested engine code
// (src/rig.ts, src/engine/clips.ts) that the game-side docs describe.
import { PuppetRig2D } from '../src/rig.ts';
import { applyClipToPose, markersBetween, sampleClip, clipTiming, resolveStops } from '../src/engine/clips.ts';

/** Facing of the art (+1 = faces right) from the rig's motion block. */
export function artFacing(puppet) {
  const rig = puppet?.rig || puppet?.rigSpec;
  return rig?.motion?.facing === -1 ? -1 : 1;
}

export function rigHeight(puppet) {
  const rig = puppet?.rig || puppet?.rigSpec;
  return rig?.height || 550;
}

/** World height of the puppet (units) — what its rig height maps to in the world. */
export function worldHeight(puppet) {
  return puppet?.size?.height || 2.2;
}

/** Context for a clip's reach targets (the prop's handle, the puppet's scale). */
export function reachContext(puppet, prop) {
  return { prop: prop || null, worldHeight: worldHeight(puppet) };
}

/**
 * A player advances one animation source and returns renderer frames.
 * source: { kind: 'preset', preset } | { kind: 'clip', clip }
 * opts: { faceOverride, view: 'front'|'back'|'auto', prop (the clip's prop definition, for reach targets) }
 */
export class Player {
  constructor(puppet, source, opts = {}) {
    this.puppet = puppet;
    this.source = source;
    this.opts = opts;
    this.reset();
  }

  reset() {
    this.rig = new PuppetRig2D(this.puppet);
    this.t = 0;
    this.lastFace = null;
    this.fired = [];
    this.eventCursor = 0;
    this.itemShown = true;
    this.offhandShown = true;
    const src = this.source;
    if (src.kind === 'preset') {
      if (src.preset.gait) this.rig.gaitStyle = src.preset.gait;
      this.events = [...(src.preset.events || [])].sort((a, b) => a.t - b.t);
      this.duration = src.preset.duration;
      this.loop = true;
    } else {
      this.resolved = resolveStops(src.clip);
      this.duration = clipTiming(src.clip).duration;
      this.loop = !!src.clip.loop;
      this.itemShown = src.clip.itemStart !== 'hidden';
      this.offhandShown = src.clip.offhandStart !== 'hidden';
    }
    if (this.opts.faceOverride) this.rig.expressionEngine.forcedState = this.opts.faceOverride;
    this.rig.update(0);
  }

  /** Advances by dt seconds (0 = re-sample) and returns { frame, markers }. */
  step(dt) {
    const t0 = this.t;
    this.t += dt;
    const markers = [];
    const src = this.source;
    if (src.kind === 'preset') {
      if (this.t > this.duration) {
        this.reset();
        this.t = 0;
      }
      while (this.eventCursor < this.events.length && this.events[this.eventCursor].t <= this.t + 1e-6) {
        const ev = this.events[this.eventCursor++];
        markers.push(ev);
        if (ev.type === 'setState' && ev.state) this.rig.setState(ev.state);
        else if (ev.type === 'impulse' && ev.part) this.rig.injectImpulse(ev.part, ev.impulse);
        else if (ev.type === 'paperFlip' && ev.facing) this.rig.triggerPaperFlip(ev.facing);
        else if (ev.type === 'face' && ev.faceState && !this.opts.faceOverride) this.rig.triggerFace(ev.faceState);
      }
      const pose = this.rig.update(dt);
      if (this.opts.view === 'back' || this.opts.view === 'front') pose.paperFlip = { ...pose.paperFlip, showingBack: this.opts.view === 'back' };
      return { frame: { t: this.t, pose }, markers };
    }
    const clip = src.clip;
    for (const m of markersBetween(clip, t0, this.t)) {
      markers.push(m);
      // grab / release markers show / hide the held item; value "offhand" = the other hand's item
      const key = m.value === 'offhand' ? 'offhandShown' : 'itemShown';
      if (m.type === 'grab') this[key] = true;
      if (m.type === 'release') this[key] = false;
    }
    if (!this.loop && !this.noReplay && this.t > this.duration + 0.6) {
      // one-shot clips hold their last pose briefly, then replay
      this.reset();
      return this.step(0);
    }
    const sample = sampleClip(clip, this.t, this.resolved);
    if (sample.face !== this.lastFace && !this.opts.faceOverride) {
      // a clip's expression is authored: it overrides moods and reactions until the clip changes it
      this.lastFace = sample.face;
      this.rig.expressionEngine.forcedState = sample.face || null;
    }
    const rigPose = this.rig.update(dt);
    const view = this.opts.view && this.opts.view !== 'auto' ? this.opts.view : clip.view === 'back' ? 'back' : 'front';
    const pose = applyClipToPose(rigPose, sample, clip, artFacing(this.puppet), rigHeight(this.puppet), this.t, view, reachContext(this.puppet, this.opts.prop));
    pose.paperFlip = { ...pose.paperFlip, showingBack: view === 'back' };
    return { frame: { t: this.t, pose }, markers, sample };
  }

  /** Jumps to time t (re-simulating springs from the start for a stable look). */
  seek(t) {
    this.reset();
    const target = this.loop ? t : Math.min(t, this.duration + 0.5);
    const dt = 1 / 30;
    this.noReplay = true;
    let out = this.step(0);
    while (this.t + dt <= target) out = this.step(dt);
    if (target > this.t) out = this.step(target - this.t);
    this.noReplay = false;
    return out;
  }
}

/** A single frame of a clip at time t (fresh rig: no springs) — onion skins, thumbnails. */
export function clipFrameAt(puppet, clip, t, opts = {}) {
  const rig = new PuppetRig2D(puppet);
  rig.update(0);
  const sample = sampleClip(clip, t);
  rig.expressionEngine.forcedState = sample.face || null;
  const rigPose = rig.update(0);
  const view = opts.view && opts.view !== 'auto' ? opts.view : clip.view === 'back' ? 'back' : 'front';
  const pose = applyClipToPose(rigPose, sample, clip, artFacing(puppet), rigHeight(puppet), t, view, reachContext(puppet, opts.prop));
  pose.paperFlip = { ...pose.paperFlip, showingBack: view === 'back' };
  return { frame: { t, pose }, sample };
}

/**
 * A still rest pose for previews (outfit, face, thumbnails). The face comes from the real rig so
 * legacy slot faces resolve their sprites; `expression` forces a state, `back` shows the back view.
 */
export function restFrameFor(puppet, { back = false, expression = 'idle' } = {}) {
  const rig = new PuppetRig2D(puppet);
  const legacy = puppet?.face && !puppet?.features;
  let state = expression;
  if (legacy) {
    const alias = { blink: puppet.face.blinkState || 'blink', sad: 'worried' }[expression] || expression;
    state = puppet.face.states[alias] ? alias : puppet.face.defaultState;
  }
  rig.expressionEngine.forcedState = state;
  const pose = rig.update(0);
  pose.paperFlip = { ...pose.paperFlip, showingBack: back, scaleX: 1 };
  // a still frame: no idle sway / breathing offsets
  for (const k of Object.keys(pose.parts)) pose.parts[k] = { ...pose.parts[k], x: 0, y: 0, rotationDeg: 0, scaleX: 1, scaleY: 1 };
  pose.face = { ...pose.face, isBlinking: expression === 'blink', headShakeOffset: 0 };
  return { t: 0, pose };
}
