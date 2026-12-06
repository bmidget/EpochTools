import type {
  ExpressionConditionData,
  ExpressionReactionData,
  PaperFlipConfig,
  PuppetDefinition,
  PuppetFaceLayerSpec,
  PuppetFaceState,
  PuppetStateName,
  SpringDamperParams,
} from '../../../shared/src/schemas.ts';

export interface HeldItemPoseSpec {
  shoulder: number;
  elbow: number;
  abduct: number;
  swing: number;
  layer: 'front' | 'body' | 'under' | 'behind';
  coverHand: boolean;
}

export class PuppetHoldHelper {
  public static resolveHoldPose(
    holdStyle: string | undefined,
    view: 'front' | 'back'
  ): HeldItemPoseSpec {
    const style = (holdStyle ?? 'hang').toLowerCase();
    if (style === 'raise') {
      return {
        shoulder: 12,
        elbow: 80,
        abduct: 8,
        swing: 0.3,
        layer: view === 'back' ? 'behind' : 'front',
        coverHand: true,
      };
    }
    if (style === 'brace') {
      return {
        shoulder: 10,
        elbow: 65,
        abduct: 0,
        swing: 0.25,
        layer: view === 'back' ? 'behind' : 'front',
        coverHand: false,
      };
    }
    return {
      shoulder: 0,
      elbow: 10,
      abduct: 4,
      swing: 0.6,
      layer: 'body',
      coverHand: true,
    };
  }
}

export interface TwoSegmentLimbPose {
  upperRotDeg: number;
  upperStretch: number;
  midRotDeg: number;
  midStretch: number;
  endRotDeg: number;
}

export interface PuppetGaitFrame {
  bodyOffsetX: number;
  bodyOffsetY: number;
  bodyRotDeg: number;
  torsoRotDeg: number;
  headRotDeg: number;
  groundLiftPx: number;
  bouncePx: number;
  legL: TwoSegmentLimbPose;
  legR: TwoSegmentLimbPose;
  armL: TwoSegmentLimbPose;
  armR: TwoSegmentLimbPose;
  /** Gait model that produced this frame. */
  style?: GaitStyle;
  /**
   * When true the renderer plants the lowest foot on the ground line (pelvis
   * bob emerges from the actual leg geometry instead of a canned hop).
   */
  grounded?: boolean;
  /** Extra lift (fraction of leg length) during a run's flight phase. */
  flight?: number;
  /**
   * Normalised pelvis bob (0 = lowest, 1 = highest, two bumps per stride). Used
   * for figures without legs to plant (long skirts, tails, floating characters).
   */
  bob01?: number;
  /**
   * The leg / arm pose over one stride, sampled at `GAIT_TABLE_SIZE` evenly
   * spaced phase offsets from the right leg (entry k = phase + k/N; the left
   * leg is entry N/2). Lets a rig with any number of legs give each leg its own
   * gait phase (quadruped walk, insect tripod, spider tetrapod).
   */
  legTable?: TwoSegmentLimbPose[];
  armTable?: TwoSegmentLimbPose[];
}

/** Samples per stride in `PuppetGaitFrame.legTable` / `armTable`. */
export const GAIT_TABLE_SIZE = 16;

/** Rounds a limb pose to 0.01° (gait tables travel in every sampled frame). */
function compact(p: TwoSegmentLimbPose): TwoSegmentLimbPose {
  const r = (v: number) => Math.round(v * 100) / 100;
  return { upperRotDeg: r(p.upperRotDeg), upperStretch: r(p.upperStretch), midRotDeg: r(p.midRotDeg), midStretch: r(p.midStretch), endRotDeg: r(p.endRotDeg) };
}

export type GaitStyle = 'waddle' | 'natural' | 'run';

export interface NaturalGaitParams {
  /** Scales hip swing (1 = human walking angles; paper puppets read well at ~0.8). */
  stride: number;
  /** Scales knee flexion. */
  knee: number;
  /** Scales arm swing. */
  arms: number;
  /** Forward lean of the torso (deg). */
  lean: number;
  /** Seconds per full gait cycle (two steps). */
  cycle: number;
}

export const NATURAL_GAIT_PRESETS: Record<'natural' | 'run', NaturalGaitParams> = {
  natural: { stride: 0.8, knee: 1, arms: 1, lean: 2.5, cycle: 1.05 },
  run: { stride: 0.85, knee: 1, arms: 1, lean: 9, cycle: 0.68 },
};

/**
 * Direct port of Unity's `PuppetGait.cs` (hip/knee flexion curves, 3D-to-paper projection,
 * pelvis sway/roll, and counter-swinging 2-segment arms with elbow bend).
 */
export class PuppetGaitSolver {
  private static readonly TAU = Math.PI * 2;
  private static readonly DEG_TO_RAD = Math.PI / 180;
  private static readonly RAD_TO_DEG = 180 / Math.PI;

  public static hipFlex(phase01: number, ampDeg: number): number {
    return ampDeg * (0.3 + Math.cos(this.TAU * (phase01 - 0.03)));
  }

  public static kneeFlex(phase01: number, loadDeg: number, liftDeg: number, ampNorm: number): number {
    return (
      4 * ampNorm +
      loadDeg * this.gauss(phase01, 0.15, 0.07) +
      liftDeg * this.gauss(phase01, 0.72, 0.1)
    );
  }

  private static gauss(p: number, mu: number, sigma: number): number {
    const raw = (((p - mu + 0.5) % 1) + 1) % 1;
    const d = raw - 0.5;
    return Math.exp(-0.5 * (d / sigma) * (d / sigma));
  }

  public static project(
    pitchDeg: number,
    yawDeg: number,
    depth: number,
    viewSign: 1 | -1
  ): { x: number; y: number } {
    const a = pitchDeg * this.DEG_TO_RAD;
    const y = yawDeg * this.DEG_TO_RAD;
    const towardViewer = Math.sin(a) * Math.cos(y) * viewSign;
    return {
      x: Math.sin(a) * Math.sin(y),
      y: -Math.cos(a) - depth * towardViewer,
    };
  }

  public static angleFromDown(v: { x: number; y: number }): number {
    return Math.atan2(v.x, -v.y) * this.RAD_TO_DEG;
  }

  public static solveWalk(
    phase01: number,
    amp: number,
    yawDeg: number,
    viewSign: 1 | -1,
    heightPx: number,
    holdL?: HeldItemPoseSpec | null,
    holdR?: HeldItemPoseSpec | null
  ): PuppetGaitFrame {
    const phL = ((phase01 % 1) + 1) % 1;
    const phR = (phL + 0.5) % 1;
    const sn = Math.sin(this.TAU * phL);
    const yawSin = Math.sin(yawDeg * this.DEG_TO_RAD);

    const legSwing = 26;
    const kneeLift = 60;
    const kneeLoad = 14;
    const armSwing = 24;
    const elbowBend = 25;
    const hipSway = 0.014;
    const hipRoll = 4.0;
    const leanAmp = 5.0;
    const depth = 0.35;
    const bounceAmp = 0.035;

    const sway = -hipSway * heightPx * amp * sn;
    const roll = -hipRoll * amp * sn;
    const lean = leanAmp * amp * yawSin;

    const solveLeg = (ph: number): { pose: TwoSegmentLimbPose; drop: number } => {
      const a1 = this.hipFlex(ph, legSwing * amp);
      const a2 = a1 - this.kneeFlex(ph, kneeLoad * amp, kneeLift * amp, amp);
      const upper = this.project(a1, yawDeg, depth, viewSign);
      const lower = this.project(a2, yawDeg, depth, viewSign);
      const upperAng = this.angleFromDown(upper);
      const lowerAng = this.angleFromDown(lower);
      const comp = -roll - this.RAD_TO_DEG * (sway / Math.max(1, heightPx * 0.38));
      const upperMag = Math.hypot(upper.x, upper.y);
      const lowerMag = Math.hypot(lower.x, lower.y);
      const drop = -(upper.y + lower.y) * 0.5;
      return {
        pose: {
          upperRotDeg: upperAng + comp,
          upperStretch: upperMag - 1,
          midRotDeg: lowerAng - upperAng,
          midStretch: lowerMag - 1,
          endRotDeg: -(lowerAng + comp + roll),
        },
        drop,
      };
    };

    const legL = solveLeg(phL);
    const legR = solveLeg(phR);
    const groundLiftPx = Math.max(0, Math.max(legL.drop, legR.drop) - 1.0) * (heightPx * 0.28);
    const bouncePx = bounceAmp * heightPx * amp * Math.abs(sn);

    const solveArm = (ph: number, sideIdx: 0 | 1, hold?: HeldItemPoseSpec | null): TwoSegmentLimbPose => {
      const a = amp * (hold ? hold.swing : 1);
      let swing = -armSwing * a * Math.cos(this.TAU * (ph - 0.03)) + 3 * a;
      const forward = Math.max(0, swing / Math.max(1e-3, armSwing));
      let elbow = elbowBend * a * (0.55 + 0.45 * forward);
      let outward = 0;
      if (hold) {
        swing += hold.shoulder;
        elbow += hold.elbow;
        outward = hold.abduct * (sideIdx === 0 ? -1 : 1);
      }
      const u = this.project(swing, yawDeg, depth * 0.5, viewSign);
      const l = this.project(swing + elbow, yawDeg, depth * 0.5, viewSign);
      const uAng = this.angleFromDown(u);
      const lAng = this.angleFromDown(l);
      return {
        upperRotDeg: uAng + outward,
        upperStretch: Math.hypot(u.x, u.y) - 1,
        midRotDeg: lAng - uAng,
        midStretch: Math.hypot(l.x, l.y) - 1,
        endRotDeg: hold ? -(lAng + outward) : 0,
      };
    };

    return {
      bodyOffsetX: sway,
      bodyOffsetY: 0,
      bodyRotDeg: roll,
      torsoRotDeg: -roll * 0.6 - lean,
      headRotDeg: -roll * 0.32 + lean * 0.6,
      groundLiftPx,
      bouncePx,
      legL: legL.pose,
      legR: legR.pose,
      armL: solveArm(phL, 0, holdL),
      armR: solveArm(phR, 1, holdR),
    };
  }
}

/**
 * Natural human walking / running, from clinical gait curves (sagittal plane),
 * mapped onto the paper puppet's screen plane (facing +x):
 *  - hip flexion ±, knee with loading-response bend and ~60° swing flexion
 *    (≈100° running), ankle roll (heel strike → flat → toe-off)
 *  - arms swing opposite to the legs, elbows bend more on the forward swing
 *  - torso leans slightly forward with a small step rhythm, head stabilises
 * Feet are planted by the renderer (`grounded`), so the pelvis bob comes from
 * the actual leg lengths and no foot slides through the ground.
 */
export class NaturalGaitSolver {
  private static readonly TAU = Math.PI * 2;

  /** Periodic gaussian bump on a 0..1 cycle. */
  public static bump(p: number, mu: number, sigma: number): number {
    let d = (((p - mu) % 1) + 1.5) % 1 - 0.5;
    d /= sigma;
    return Math.exp(-0.5 * d * d);
  }

  /** Joint angles (deg, flexion positive) for one leg at cycle phase p (0 = heel strike). */
  public static legAngles(p: number, run: boolean): { hip: number; knee: number; foot: number } {
    const b = this.bump.bind(this);
    if (run) {
      return {
        hip: 15 + 35 * Math.cos(this.TAU * (p - 0.88)),
        knee: 14 + 24 * b(p, 0.14, 0.06) + 100 * b(p, 0.68, 0.12),
        foot: -10 * b(p, 0.0, 0.04) + 32 * b(p, 0.42, 0.07) + 8 * b(p, 0.8, 0.1),
      };
    }
    return {
      hip: 10 + 20 * Math.cos(this.TAU * (p - 0.9)),
      knee: 5 + 15 * b(p, 0.13, 0.06) + 57 * b(p, 0.72, 0.1),
      foot: -12 * b(p, 0.0, 0.045) + 28 * b(p, 0.6, 0.06) - 6 * b(p, 0.82, 0.08),
    };
  }

  /** Shoulder swing (deg, forward positive) and elbow flexion for the arm on the same side as a leg at phase p. */
  public static armAngles(p: number, run: boolean): { shoulder: number; elbow: number } {
    const amp = run ? 38 : 17;
    const shoulder = -amp * Math.cos(this.TAU * (p - 0.9)) + (run ? 6 : 3);
    const forward = Math.max(0, Math.min(1, (shoulder + amp) / (2 * amp)));
    const elbow = run ? 75 + 20 * forward : 12 + 22 * forward;
    return { shoulder, elbow };
  }

  public static solve(
    phase01: number,
    style: 'natural' | 'run',
    params: NaturalGaitParams = NATURAL_GAIT_PRESETS[style],
    holdL?: HeldItemPoseSpec | null,
    holdR?: HeldItemPoseSpec | null,
    /** +1 = the art faces right (walks toward +x), -1 = faces left. */
    facing: 1 | -1 = 1
  ): PuppetGaitFrame {
    const run = style === 'run';
    const f = facing;
    const phR = ((phase01 % 1) + 1) % 1;
    const phL = (phR + 0.5) % 1;

    const leg = (ph: number): TwoSegmentLimbPose => {
      const a = this.legAngles(ph, run);
      // screen plane, facing +x: forward swing = counter-clockwise = negative
      const upper = -a.hip * params.stride;
      const mid = a.knee * params.knee;
      const footWorld = a.foot;
      return {
        upperRotDeg: upper * f,
        upperStretch: 0,
        midRotDeg: mid * f,
        midStretch: 0,
        endRotDeg: (footWorld - (upper + mid)) * f,
      };
    };
    const arm = (ph: number, hold?: HeldItemPoseSpec | null): TwoSegmentLimbPose => {
      const a = this.armAngles(ph, run);
      const k = hold ? hold.swing : 1;
      let shoulder = a.shoulder * params.arms * k;
      let elbow = a.elbow * (run ? 1 : params.arms);
      if (hold) {
        shoulder += hold.shoulder;
        elbow += hold.elbow * 0.5;
      }
      return {
        upperRotDeg: -shoulder * f,
        upperStretch: 0,
        midRotDeg: -elbow * f,
        midStretch: 0,
        endRotDeg: (hold ? elbow * 0.6 : -elbow * 0.15) * f,
      };
    };

    const rhythm = Math.sin(this.TAU * 2 * phR);
    const torso = params.lean + rhythm * (run ? 2 : 1.2);
    // run: both feet leave the ground around mid-swing of each step
    const flight = run ? Math.max(0, Math.sin(this.TAU * 2 * (phR - 0.2))) * 0.06 : 0;
    return {
      bodyOffsetX: 0,
      bodyOffsetY: 0,
      bodyRotDeg: 0,
      torsoRotDeg: torso * f,
      headRotDeg: -torso * 0.55 * f,
      groundLiftPx: 0,
      bouncePx: 0,
      legL: leg(phL),
      legR: leg(phR),
      // armAngles(p) is already opposite to the same-side leg at phase p
      armL: arm(phL, holdL),
      armR: arm(phR, holdR),
      style,
      grounded: true,
      flight,
      // highest at mid-stance of each step, lowest at heel strike
      bob01: 0.5 * (1 - Math.cos(this.TAU * 2 * (phR - 0.18))),
      legTable: Array.from({ length: GAIT_TABLE_SIZE }, (_, k) => compact(leg((phR + k / GAIT_TABLE_SIZE) % 1))),
      armTable: Array.from({ length: GAIT_TABLE_SIZE }, (_, k) => compact(arm((phR + k / GAIT_TABLE_SIZE) % 1))),
    };
  }
}

export interface FaceSubjectState {
  hpPercent: number;
  isStaggered: boolean;
  isDead: boolean;
  flags: Record<string, boolean>;
  /** Game context: `combat`, `exploration`, `cutscene` … (moods may require one). */
  context?: string;
  /** Combat intent currently shown (e.g. `Attack`). */
  intent?: string;
}

export interface FaceEventInfo {
  eventName: string;
  isSource?: boolean;
  isTarget?: boolean;
  hpLost?: number;
  /** HP lost as a fraction (0..1) of max HP. */
  hpLostPercent?: number;
}

/** Small deterministic PRNG (mulberry32) so ambient expressions are reproducible per puppet. */
function seededRandom(seedText: string): () => number {
  let a = 0x9e3779b9;
  for (let i = 0; i < seedText.length; i++) a = Math.imul(a ^ seedText.charCodeAt(i), 0x85ebca6b);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Expression states of feature faces (puppets without a legacy `face.states` table): priority
 * (higher wins over a running reaction / mood), default duration, head shake and blinkability.
 */
export const FEATURE_FACE_STATES: Record<string, { priority: number; duration?: number; headShake?: number; blinkable?: boolean }> = {
  idle: { priority: 0 },
  blink: { priority: 0 },
  talk: { priority: 4, duration: 0.6 },
  happy: { priority: 6, duration: 1.2 },
  grin: { priority: 6, duration: 1.2 },
  sad: { priority: 8, duration: 1.5 },
  worried: { priority: 8, duration: 1.5 },
  menace: { priority: 9, duration: 1.2 },
  angry: { priority: 10, duration: 1.1, headShake: 1.2 },
  surprised: { priority: 12, duration: 0.9, blinkable: false },
  hurt: { priority: 20, duration: 0.7, blinkable: false },
  dizzy: { priority: 30, duration: 1.5 },
  hurt_big: { priority: 35, duration: 1.0, headShake: 2, blinkable: false },
  ko: { priority: 50, blinkable: false },
};

const KNOWN_CONDITION_KEYS = new Set(['hpBelow', 'hpAbove', 'isStaggered', 'isDead', 'hasFlag', 'flag', 'context', 'intent']);

/**
 * Expression resolution (originally ported from Unity's `PuppetFace.cs`; this file is now the
 * source of truth — docs/puppets/face.md). Priority:
 * forcedState > reaction (if priority >= mood) > mood > defaultState,
 * layered with non-inherited blinkState + conditional modifiers + ambient idle beats.
 */
export class PuppetExpressionEngine {
  private readonly definition: PuppetDefinition;
  public subject: FaceSubjectState = {
    hpPercent: 100,
    isStaggered: false,
    isDead: false,
    flags: {},
  };

  public forcedState: string | null = null;
  private reactionState: string | null = null;
  private reactionRemaining = 0;
  private reactionPriority = -1;
  private nextAmbientIn = 4.5;
  private ambientIndex = 0;

  private readonly random: () => number;

  constructor(definition: PuppetDefinition) {
    this.definition = definition;
    this.random = seededRandom(definition.id ?? 'puppet');
    const amb = definition.ambient;
    if (amb) this.nextAmbientIn = amb.minInterval ?? 4.5;
  }

  /**
   * Every field present in a condition must hold (AND). Unknown fields fail closed so a mood
   * written for a newer engine never fires by accident.
   */
  public evaluateCondition(cond?: ExpressionConditionData): boolean {
    if (!cond) return true;
    for (const key of Object.keys(cond as Record<string, unknown>)) {
      if (!KNOWN_CONDITION_KEYS.has(key)) return false;
    }
    if (cond.hpBelow !== undefined && this.subject.hpPercent > cond.hpBelow) return false;
    if (cond.hpAbove !== undefined && this.subject.hpPercent < cond.hpAbove) return false;
    if (cond.isStaggered !== undefined && this.subject.isStaggered !== cond.isStaggered) return false;
    if (cond.isDead !== undefined && this.subject.isDead !== cond.isDead) return false;
    const flag = cond.flag ?? cond.hasFlag;
    if (flag && !this.subject.flags[flag]) return false;
    if (cond.context !== undefined && this.subject.context !== cond.context) return false;
    if (cond.intent !== undefined && this.subject.intent !== cond.intent) return false;
    return true;
  }

  /** Does a reaction apply to this event (role + `when` on the event)? */
  public reactionMatches(r: ExpressionReactionData, ev: FaceEventInfo): boolean {
    if (r.event !== ev.eventName) return false;
    const role = r.role ?? (r.isSource ? 'source' : r.isTarget ? 'target' : undefined);
    if (role === 'source' && !ev.isSource) return false;
    if (role === 'target' && !ev.isTarget) return false;
    const lost = ev.hpLost ?? 0;
    const minLost = r.when?.minHpLost ?? r.minHpLost;
    if (minLost !== undefined && lost < minLost) return false;
    if (r.when?.maxHpLost !== undefined && lost > r.when.maxHpLost) return false;
    if (r.when?.minHpLostPercent !== undefined && (ev.hpLostPercent ?? 0) < r.when.minHpLostPercent) return false;
    return true;
  }

  /**
   * Fires the matching reaction with the highest state priority (ties: first listed), so a big
   * hit (`hurt_big`) wins over a normal one (`hurt`) when both match.
   */
  public handleEvent(ev: FaceEventInfo): string | null {
    const reactions = this.definition.reactions ?? [];
    let best: ExpressionReactionData | null = null;
    let bestPrio = -Infinity;
    for (const r of reactions) {
      if (!this.reactionMatches(r, ev)) continue;
      const prio = this.stateDef(r.state)?.priority ?? 10;
      if (prio > bestPrio) {
        best = r;
        bestPrio = prio;
      }
    }
    for (const r of best ? [best] : []) {
      const st = this.stateDef(r.state);
      const prio = st?.priority ?? 10;
      if (this.reactionRemaining > 0 && prio < this.reactionPriority) continue;
      this.reactionState = r.state;
      this.reactionPriority = prio;
      this.reactionRemaining = r.duration ?? st?.duration ?? 1.0;
      return r.state;
    }
    return null;
  }

  public triggerReaction(state: string, durationOverride?: number): void {
    const st = this.stateDef(state);
    const prio = st?.priority ?? 10;
    if (this.reactionRemaining > 0 && prio < this.reactionPriority) return;
    this.reactionState = state;
    this.reactionPriority = prio;
    this.reactionRemaining = durationOverride ?? st?.duration ?? 1.0;
  }

  /** State definition: the legacy face table, else the feature-face defaults. */
  public stateDef(name: string): { priority?: number; duration?: number; headShake?: number; headTilt?: number; blinkable?: boolean } | undefined {
    const legacy = this.definition.face?.states[name];
    if (legacy) return legacy;
    if (this.definition.face) return undefined;
    if (!this.definition.features) return undefined;
    return FEATURE_FACE_STATES[name] ?? { priority: 10 };
  }

  public step(dt: number): { activeState: string; activeModifierIndices: number[] } {
    const face = this.definition.face;
    if (!face && !this.definition.features) return { activeState: 'idle', activeModifierIndices: [] };

    if (this.reactionRemaining > 0) {
      this.reactionRemaining = Math.max(0, this.reactionRemaining - dt);
      if (this.reactionRemaining === 0) {
        this.reactionState = null;
        this.reactionPriority = -1;
      }
    }

    // Evaluate moods
    let moodState: string | null = null;
    let moodPriority = -Infinity;
    for (const m of this.definition.moods ?? []) {
      const st = this.stateDef(m.state);
      if (!st) continue;
      const prio = st.priority ?? 0;
      if (prio <= moodPriority) continue;
      if (!this.evaluateCondition(m.when)) continue;
      moodState = m.state;
      moodPriority = prio;
    }

    // Ambient idle personality: a weighted random beat every minInterval..maxInterval seconds
    const ambient = this.definition.ambient;
    if (!this.forcedState && !this.reactionState && !moodState && ambient && ambient.entries.length > 0) {
      this.nextAmbientIn -= dt;
      if (this.nextAmbientIn <= 0) {
        const total = ambient.entries.reduce((a, e) => a + Math.max(0, e.weight ?? 1), 0);
        let pick = this.random() * (total || 1);
        let entry = ambient.entries[0]!;
        for (const e of ambient.entries) {
          pick -= Math.max(0, e.weight ?? 1);
          if (pick <= 0) {
            entry = e;
            break;
          }
        }
        this.ambientIndex += 1;
        this.triggerReaction(entry.state, entry.duration ?? 1.2);
        const lo = ambient.minInterval ?? 4.5;
        const hi = Math.max(lo, ambient.maxInterval ?? lo);
        this.nextAmbientIn = lo + (hi - lo) * this.random();
      }
    }

    let activeState = face?.defaultState ?? 'idle';
    if (this.forcedState && this.stateDef(this.forcedState)) {
      activeState = this.forcedState;
    } else if (this.reactionState && (!moodState || this.reactionPriority >= moodPriority)) {
      activeState = this.reactionState;
    } else if (moodState) {
      activeState = moodState;
    }

    const activeModifierIndices: number[] = [];
    const activeDef = face?.states[activeState] as PuppetFaceState & { suppressModifiers?: boolean } | undefined;
    if (face && !activeDef?.suppressModifiers && face.modifiers) {
      face.modifiers.forEach((mod, idx) => {
        if (this.evaluateCondition(mod.when)) {
          activeModifierIndices.push(idx);
        }
      });
    }

    return { activeState, activeModifierIndices };
  }
}

export interface SpringState {
  angleDeg: number;
  velocityDegPerSec: number;
  targetAngleDeg: number;
}

export interface PaperFlipFrame {
  active: boolean;
  progress: number;
  scaleX: number;
  scaleY: number;
  facing: 1 | -1;
  showingBack: boolean;
}

export interface PartPose {
  x: number;
  y: number;
  rotationDeg: number;
  scaleX: number;
  scaleY: number;
}

export interface ResolvedFaceFrame {
  stateName: string;
  headShake: number;
  headShakeOffset: number;
  headTilt: number;
  isBlinking: boolean;
  glanceOffset: { x: number; y: number };
  layers: Record<string, PuppetFaceLayerSpec | null>;
}

export interface PuppetRigPose {
  state: PuppetStateName;
  stateTime: number;
  facing: 1 | -1;
  jumpHeight: number;
  rootScale: { x: number; y: number };
  paperFlip: PaperFlipFrame;
  gait: PuppetGaitFrame;
  parts: {
    torso: PartPose;
    head: PartPose;
    hat: PartPose;
    cape: PartPose;
    leadArm: PartPose;
    offArm: PartPose;
    heldWeapon: PartPose;
    legs: PartPose;
  };
  face: ResolvedFaceFrame;
}

const DEFAULT_SPRINGS: Record<'head' | 'hat' | 'cape' | 'heldWeapon', SpringDamperParams> = {
  head: { stiffness: 180, damping: 16, mass: 1.0, maxAngleDeg: 28 },
  hat: { stiffness: 130, damping: 11, mass: 0.8, maxAngleDeg: 38 },
  cape: { stiffness: 95, damping: 8, mass: 1.2, maxAngleDeg: 55 },
  heldWeapon: { stiffness: 210, damping: 18, mass: 1.1, maxAngleDeg: 65 },
};

/**
 * 2nd-order spring-damper solver using sub-stepped semi-implicit Euler integration.
 */
export class SpringDamperSolver {
  public static step(
    state: SpringState,
    params: SpringDamperParams,
    dt: number
  ): SpringState {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const subSteps = safeDt > 0.016 ? 2 : 1;
    const h = safeDt / subSteps;

    let angle = state.angleDeg;
    let vel = state.velocityDegPerSec;
    const mass = Math.max(0.1, params.mass);

    for (let i = 0; i < subSteps; i++) {
      const displacement = angle - state.targetAngleDeg;
      const springForce = -params.stiffness * displacement;
      const dampingForce = -params.damping * vel;
      const accel = (springForce + dampingForce) / mass;
      vel += accel * h;
      angle += vel * h;

      if (angle > params.maxAngleDeg) {
        angle = params.maxAngleDeg;
        vel *= -0.35;
      } else if (angle < -params.maxAngleDeg) {
        angle = -params.maxAngleDeg;
        vel *= -0.35;
      }
    }

    return {
      angleDeg: angle,
      velocityDegPerSec: vel,
      targetAngleDeg: state.targetAngleDeg,
    };
  }

  public static applyImpulse(state: SpringState, impulseDegPerSec: number): SpringState {
    return {
      ...state,
      velocityDegPerSec: state.velocityDegPerSec + impulseDegPerSec,
    };
  }
}

export interface WeaponAttachmentConfig {
  hand: 'left_hand' | 'right_hand';
  offsetX: number;
  offsetY: number;
  scale: number;
}

export class PuppetRig2D {
  public readonly definition: PuppetDefinition;
  public state: PuppetStateName = 'Idle';
  public stateTime = 0;
  /** How the Walk state moves: classic paper waddle, natural walk, or run. */
  public gaitStyle: GaitStyle = 'waddle';
  public facing: 1 | -1 = 1;
  public weaponAttachment: WeaponAttachmentConfig = {
    hand: 'right_hand',
    offsetX: 10,
    offsetY: 6,
    scale: 1.0,
  };

  private springs: Record<'head' | 'hat' | 'cape' | 'heldWeapon', SpringState> = {
    head: { angleDeg: 0, velocityDegPerSec: 0, targetAngleDeg: 0 },
    hat: { angleDeg: 0, velocityDegPerSec: 0, targetAngleDeg: 0 },
    cape: { angleDeg: 0, velocityDegPerSec: 0, targetAngleDeg: 0 },
    heldWeapon: { angleDeg: 0, velocityDegPerSec: 0, targetAngleDeg: 0 },
  };

  private flipTimer = -1;
  private flipFromFacing: 1 | -1 = 1;
  private flipToFacing: 1 | -1 = 1;

  private activeFaceOverride: string | null = null;
  private faceOverrideRemaining = 0;
  private blinkTimer = 2.5;
  private blinkRemaining = 0;
  public readonly expressionEngine: PuppetExpressionEngine;

  constructor(definition: PuppetDefinition) {
    this.definition = definition;
    this.expressionEngine = new PuppetExpressionEngine(definition);
  }

  public setState(nextState: PuppetStateName, resetTime = true): void {
    if (this.state !== nextState || resetTime) {
      this.state = nextState;
      this.stateTime = 0;
      this.applyStateEntryImpulses(nextState);
    }
  }

  private applyStateEntryImpulses(nextState: PuppetStateName): void {
    if (nextState === 'Attack') {
      this.injectImpulse('cape', -160);
      this.injectImpulse('hat', -95);
      this.injectImpulse('heldWeapon', 210);
      this.triggerFace('angry', 0.8);
    } else if (nextState === 'Hit') {
      this.injectImpulse('head', -220);
      this.injectImpulse('hat', -260);
      this.injectImpulse('cape', 190);
      this.triggerFace('hurt', 0.9);
    } else if (nextState === 'Staggered') {
      this.injectImpulse('head', 140);
      this.injectImpulse('heldWeapon', -180);
      this.triggerFace('dizzy', 1.2);
    } else if (nextState === 'Defend') {
      this.injectImpulse('cape', 90);
      this.triggerFace('menace', 0.7);
    } else if (nextState === 'InteractChest') {
      this.injectImpulse('hat', 80);
      this.injectImpulse('head', 60);
    } else if (nextState === 'CutsceneEmote') {
      this.injectImpulse('head', 110);
      this.injectImpulse('hat', 130);
    }
  }

  public attachWeapon(
    hand: 'left_hand' | 'right_hand',
    offsetX = 10,
    offsetY = 6,
    scale = 1.0
  ): void {
    this.weaponAttachment = { hand, offsetX, offsetY, scale };
  }

  public injectImpulse(
    part: 'head' | 'hat' | 'cape' | 'heldWeapon',
    impulseDegPerSec: number
  ): void {
    this.springs[part] = SpringDamperSolver.applyImpulse(this.springs[part], impulseDegPerSec);
  }

  public triggerPaperFlip(targetFacing: 1 | -1): void {
    if (targetFacing === this.facing && this.flipTimer < 0) return;
    this.flipFromFacing = this.facing;
    this.flipToFacing = targetFacing;
    this.flipTimer = 0;
    this.injectImpulse('cape', 220 * -targetFacing);
    this.injectImpulse('hat', 120 * -targetFacing);
  }

  public triggerFace(faceState: string, durationOverride?: number): void {
    this.expressionEngine.triggerReaction(faceState, durationOverride);
    const faceDef = this.expressionEngine.stateDef(faceState);
    const currentPriority = this.activeFaceOverride
      ? (this.expressionEngine.stateDef(this.activeFaceOverride)?.priority ?? 0)
      : -1;
    const nextPriority = faceDef?.priority ?? 5;

    if (this.faceOverrideRemaining > 0 && nextPriority < currentPriority) {
      return;
    }
    this.activeFaceOverride = faceState;
    this.faceOverrideRemaining = durationOverride ?? faceDef?.duration ?? 0.8;
  }

  public getSpringState(part: 'head' | 'hat' | 'cape' | 'heldWeapon'): SpringState {
    return { ...this.springs[part] };
  }

  public update(dt: number): PuppetRigPose {
    const safeDt = Math.max(0, dt);
    this.stateTime += safeDt;

    // Update paper flip
    const flipCfg: PaperFlipConfig = this.definition.paperFlip ?? {
      duration: 0.24,
      axis: 'y',
      midpointSwap: true,
    };
    let paperFlip: PaperFlipFrame = {
      active: false,
      progress: 1,
      scaleX: this.facing,
      scaleY: 1,
      facing: this.facing,
      showingBack: false,
    };

    if (this.flipTimer >= 0) {
      this.flipTimer += safeDt;
      const t = Math.min(1, this.flipTimer / Math.max(0.01, flipCfg.duration));
      const cosVal = Math.cos(t * Math.PI);
      const currentFacing: 1 | -1 = t < 0.5 ? this.flipFromFacing : this.flipToFacing;
      const scaleAbs = Math.max(0.05, Math.abs(cosVal));
      paperFlip = {
        active: t < 1,
        progress: t,
        scaleX: currentFacing * scaleAbs,
        scaleY: 1 + (1 - scaleAbs) * 0.04,
        facing: currentFacing,
        showingBack: flipCfg.midpointSwap ? t >= 0.45 && t <= 0.55 : false,
      };
      if (t >= 1) {
        this.facing = this.flipToFacing;
        this.flipTimer = -1;
      }
    }

    // Update face timers & expression engine
    const exprEval = this.expressionEngine.step(safeDt);
    if (this.faceOverrideRemaining > 0) {
      this.faceOverrideRemaining = Math.max(0, this.faceOverrideRemaining - safeDt);
      if (this.faceOverrideRemaining === 0) {
        this.activeFaceOverride = null;
      }
    }
    this.blinkTimer -= safeDt;
    if (this.blinkTimer <= 0) {
      const blinkCfg = this.definition.face?.blink;
      this.blinkRemaining = blinkCfg?.duration ?? 0.12;
      this.blinkTimer = blinkCfg?.minInterval ?? 2.8;
    }
    if (this.blinkRemaining > 0) {
      this.blinkRemaining = Math.max(0, this.blinkRemaining - safeDt);
    }

    // Compute primary procedural pose for current state
    const primary = this.computePrimaryPose(this.state, this.stateTime);

    // Update spring targets from primary motion
    this.springs.head.targetAngleDeg = primary.headTarget;
    this.springs.hat.targetAngleDeg = primary.headTarget * 1.15;
    this.springs.cape.targetAngleDeg = primary.capeTarget;
    this.springs.heldWeapon.targetAngleDeg = primary.weaponTarget;

    const springOverrides = this.definition.secondarySprings ?? {};
    for (const part of ['head', 'hat', 'cape', 'heldWeapon'] as const) {
      const params = springOverrides[part] ?? DEFAULT_SPRINGS[part];
      this.springs[part] = SpringDamperSolver.step(this.springs[part], params, safeDt);
    }

    const face = this.resolveFaceState(exprEval.activeState, exprEval.activeModifierIndices);

    const viewSign: 1 | -1 = paperFlip.showingBack ? -1 : 1;
    const walkAmp = this.state === 'Walk' ? 1.0 : 0.0;
    const walkPhase = (this.stateTime * 1.45) % 1;
    const holdR =
      this.weaponAttachment.hand === 'right_hand'
        ? PuppetHoldHelper.resolveHoldPose('hang', paperFlip.showingBack ? 'back' : 'front')
        : null;
    const holdL =
      this.weaponAttachment.hand === 'left_hand'
        ? PuppetHoldHelper.resolveHoldPose('hang', paperFlip.showingBack ? 'back' : 'front')
        : null;
    const natural = this.state === 'Walk' && this.gaitStyle !== 'waddle';
    let gait: PuppetGaitFrame;
    if (natural) {
      const style = this.gaitStyle === 'run' ? 'run' : 'natural';
      const params = NATURAL_GAIT_PRESETS[style];
      const facing = (this.definition.rig as { motion?: { facing?: number } } | undefined)?.motion?.facing === -1 ? -1 : 1;
      gait = NaturalGaitSolver.solve(this.stateTime / params.cycle, style, params, holdL, holdR, facing);
      // the natural gait replaces the waddle's hop, squash and lean
      primary.torsoY = 0;
      primary.jumpHeight = 0;
      primary.rootScale = { x: 1, y: 1 };
      primary.lean = 0;
      primary.headBobY = 0;
      primary.legSwing = gait.legR.upperRotDeg;
      primary.leadSwing = gait.armR.upperRotDeg;
      primary.offSwing = gait.armL.upperRotDeg;
    } else {
      gait =
        walkAmp > 0
          ? PuppetGaitSolver.solveWalk(walkPhase, walkAmp, 35, viewSign, 620, holdL, holdR)
          : PuppetGaitSolver.solveWalk(0, 0, 35, viewSign, 620, holdL, holdR);
    }

    return {
      state: this.state,
      stateTime: this.stateTime,
      facing: paperFlip.facing,
      jumpHeight: primary.jumpHeight,
      rootScale: primary.rootScale,
      paperFlip,
      gait,
      parts: {
        torso: {
          x: primary.torsoX,
          y: primary.torsoY,
          rotationDeg: primary.lean,
          scaleX: primary.torsoScaleX,
          scaleY: primary.torsoScaleY,
        },
        head: {
          x: primary.torsoX + primary.lean * 0.25 + face.headShakeOffset,
          y: primary.torsoY - 46 + primary.headBobY,
          rotationDeg: this.springs.head.angleDeg + face.headTilt,
          scaleX: 1,
          scaleY: 1,
        },
        hat: {
          x: primary.torsoX + primary.lean * 0.3,
          y: primary.torsoY - 68,
          rotationDeg: this.springs.hat.angleDeg,
          scaleX: 1,
          scaleY: 1,
        },
        cape: {
          x: primary.torsoX - 10,
          y: primary.torsoY - 12,
          rotationDeg: this.springs.cape.angleDeg,
          scaleX: 1,
          scaleY: 1,
        },
        leadArm: {
          x: primary.torsoX + 12,
          y: primary.torsoY - 22,
          rotationDeg: primary.leadSwing,
          scaleX: 1,
          scaleY: 1,
        },
        offArm: {
          x: primary.torsoX - 12,
          y: primary.torsoY - 20,
          rotationDeg: primary.offSwing,
          scaleX: 1,
          scaleY: 1,
        },
        heldWeapon: {
          x:
            (this.weaponAttachment.hand === 'left_hand'
              ? primary.torsoX - 12
              : primary.torsoX + 12) + this.weaponAttachment.offsetX,
          y: primary.torsoY - 20 + this.weaponAttachment.offsetY,
          rotationDeg: this.springs.heldWeapon.angleDeg,
          scaleX: this.weaponAttachment.scale,
          scaleY: this.weaponAttachment.scale,
        },
        legs: {
          x: 0,
          y: 0,
          rotationDeg: primary.legSwing,
          scaleX: 1,
          scaleY: 1,
        },
      },
      face,
    };
  }

  private computePrimaryPose(
    state: PuppetStateName,
    t: number
  ): {
    torsoX: number;
    torsoY: number;
    torsoScaleX: number;
    torsoScaleY: number;
    headBobY: number;
    jumpHeight: number;
    rootScale: { x: number; y: number };
    lean: number;
    leadSwing: number;
    offSwing: number;
    legSwing: number;
    headTarget: number;
    capeTarget: number;
    weaponTarget: number;
  } {
    switch (state) {
      case 'Walk': {
        // Mirrors PuppetAnimator.Walk() in Unity
        const ph = t * 9.0;
        const sin = Math.sin(ph);
        const hop = Math.abs(sin) * 6.5;
        const contact = 1 - Math.abs(sin);
        return {
          torsoX: 0,
          torsoY: -hop,
          torsoScaleX: 1,
          torsoScaleY: 1,
          headBobY: -Math.abs(Math.sin(ph - 0.6)) * 2.5,
          jumpHeight: hop,
          rootScale: { x: 1 + 0.035 * contact, y: 1 - 0.05 * contact },
          lean: -sin * 7,
          leadSwing: -sin * 26,
          offSwing: -sin * 26,
          legSwing: sin * 28,
          headTarget: sin * 3.5,
          capeTarget: -16 - Math.abs(sin) * 12,
          weaponTarget: sin * 14,
        };
      }
      case 'Jump': {
        // Mirrors PuppetAnimator.Jump() Crouch -> Rise -> Fall -> Land (1.0s cycle)
        const cyc = (t % 1.0);
        let crouch = 0;
        let stretch = 0;
        let armsUp = 0;
        let jumpHeight = 0;
        const easeOut = (u: number) => 1 - (1 - u) * (1 - u);

        if (cyc < 0.16) {
          crouch = easeOut(cyc / 0.16);
          armsUp = -0.35 * crouch;
        } else if (cyc < 0.52) {
          const u = (cyc - 0.16) / 0.36;
          stretch = 1 - u;
          armsUp = 0.85;
          jumpHeight = Math.sin(u * Math.PI * 0.5) * 95;
        } else if (cyc < 0.84) {
          const u = (cyc - 0.52) / 0.32;
          stretch = 0.35 * u;
          armsUp = 1.0;
          jumpHeight = Math.cos(u * Math.PI * 0.5) * 95;
        } else {
          const u = (cyc - 0.84) / 0.16;
          crouch = 1 - easeOut(u);
          armsUp = -0.25 * crouch;
        }

        const squash = crouch * 0.16;
        const st = stretch * 0.14;
        const flail = cyc >= 0.52 && cyc < 0.84 ? Math.sin(t * 28) * 6 : 0;
        return {
          torsoX: 0,
          torsoY: crouch * 6,
          torsoScaleX: 1,
          torsoScaleY: 1,
          headBobY: -Math.max(0, armsUp) * 2.5,
          jumpHeight,
          rootScale: {
            x: (1 + squash * 0.7) * (1 - st * 0.5),
            y: (1 - squash) * (1 + st),
          },
          lean: 0,
          leadSwing: 70 * armsUp + flail,
          offSwing: -70 * armsUp - flail,
          legSwing: -6 * crouch,
          headTarget: -armsUp * 5,
          capeTarget: -jumpHeight * 0.35,
          weaponTarget: 45 * armsUp,
        };
      }
      case 'Attack': {
        const lunge = Math.sin(Math.min(1, t / 0.45) * Math.PI);
        return {
          torsoX: lunge * 18,
          torsoY: -lunge * 4,
          torsoScaleX: 1,
          torsoScaleY: 1,
          headBobY: 0,
          jumpHeight: 0,
          rootScale: { x: 1, y: 1 },
          lean: lunge * 16,
          leadSwing: -35 + lunge * 110,
          offSwing: -lunge * 25,
          legSwing: lunge * 14,
          headTarget: -lunge * 6,
          capeTarget: -lunge * 35,
          weaponTarget: -40 + lunge * 125,
        };
      }
      case 'Defend':
        return {
          torsoX: -4,
          torsoY: -6,
          torsoScaleX: 1,
          torsoScaleY: 1,
          headBobY: 0,
          jumpHeight: 0,
          rootScale: { x: 1, y: 1 },
          lean: -8,
          leadSwing: 55,
          offSwing: 48,
          legSwing: -8,
          headTarget: -8,
          capeTarget: 12,
          weaponTarget: -140,
        };
      case 'Hit': {
        const recoil = Math.exp(-t * 5);
        return {
          torsoX: -recoil * 14,
          torsoY: -recoil * 3,
          torsoScaleX: 1,
          torsoScaleY: 1,
          headBobY: 0,
          jumpHeight: 0,
          rootScale: { x: 1, y: 1 },
          lean: -recoil * 18,
          leadSwing: -recoil * 35,
          offSwing: recoil * 25,
          legSwing: -recoil * 10,
          headTarget: -recoil * 15,
          capeTarget: recoil * 30,
          weaponTarget: -recoil * 45,
        };
      }
      case 'Staggered': {
        const wobble = Math.sin(t * 6);
        return {
          torsoX: wobble * 5,
          torsoY: -10,
          torsoScaleX: 1,
          torsoScaleY: 1,
          headBobY: 0,
          jumpHeight: 0,
          rootScale: { x: 1, y: 1 },
          lean: wobble * 12 - 10,
          leadSwing: -25 + wobble * 12,
          offSwing: -20 - wobble * 12,
          legSwing: 0,
          headTarget: 14 + wobble * 8,
          capeTarget: 22,
          weaponTarget: -65,
        };
      }
      case 'InteractChest': {
        const reach = Math.sin(Math.min(1, t / 0.8) * Math.PI);
        return {
          torsoX: reach * 10,
          torsoY: -reach * 12,
          torsoScaleX: 1,
          torsoScaleY: 1,
          headBobY: 0,
          jumpHeight: 0,
          rootScale: { x: 1, y: 1 },
          lean: reach * 22,
          leadSwing: reach * 65,
          offSwing: reach * 45,
          legSwing: 0,
          headTarget: reach * 12,
          capeTarget: -reach * 18,
          weaponTarget: -20,
        };
      }
      case 'CutsceneEmote': {
        const bounce = Math.abs(Math.sin(t * 7));
        return {
          torsoX: 0,
          torsoY: bounce * 8,
          torsoScaleX: 1,
          torsoScaleY: 1,
          headBobY: 0,
          jumpHeight: 0,
          rootScale: { x: 1, y: 1 },
          lean: Math.sin(t * 3.5) * 6,
          leadSwing: 35 + bounce * 25,
          offSwing: -15,
          legSwing: 0,
          headTarget: Math.sin(t * 4) * 8,
          capeTarget: -bounce * 20,
          weaponTarget: 10,
        };
      }
      case 'Idle':
      default: {
        // Mirrors PuppetAnimator.Idle() in Unity
        const freq = 2.2;
        const bobFreq = 4.4;
        const sway = Math.sin(t * freq) * 4.5;
        const bob = Math.cos(t * bobFreq) * 2.5;
        const tilt = 4.5;
        const breath = Math.sin(t * 2.6);
        return {
          torsoX: sway,
          torsoY: bob,
          torsoScaleX: 1 - 0.012 * breath,
          torsoScaleY: 1 + 0.022 * breath,
          headBobY: Math.cos(t * bobFreq - 0.5) * 1.25,
          jumpHeight: 0,
          rootScale: { x: 1, y: 1 },
          lean: -Math.sin(t * freq) * tilt,
          leadSwing: -Math.sin(t * freq * 0.9 + 1.1) * 5,
          offSwing: Math.sin(t * freq * 0.9 + 0.6) * 5,
          legSwing: 0,
          headTarget: Math.sin(t * freq - 0.6) * tilt * 0.8,
          capeTarget: -4 + breath * 4,
          weaponTarget: breath * 5,
        };
      }
    }
  }

  public resolveFaceState(
    engineStateName?: string,
    activeModifierIndices: number[] = []
  ): ResolvedFaceFrame {
    const faceCfg = this.definition.face;
    if (!faceCfg && this.definition.features) {
      // feature face: the engine only picks the expression; face.ts lays out the sprites
      const name = engineStateName ?? this.activeFaceOverride ?? 'idle';
      const st = this.expressionEngine.stateDef(name);
      const headShake = st?.headShake ?? 0;
      return {
        stateName: name,
        headShake,
        headShakeOffset: headShake > 0 ? Math.sin(this.stateTime * 28) * headShake : 0,
        headTilt: st?.headTilt ?? 0,
        isBlinking: (st?.blinkable ?? true) && this.blinkRemaining > 0,
        glanceOffset: { x: Number((Math.sin(this.stateTime * 1.4) * 0.5).toFixed(3)), y: 0 },
        layers: {},
      };
    }
    if (!faceCfg) {
      return {
        stateName: 'idle',
        headShake: 0,
        headShakeOffset: 0,
        headTilt: 0,
        isBlinking: false,
        glanceOffset: { x: 0, y: 0 },
        layers: {},
      };
    }

    const baseName = engineStateName ?? this.activeFaceOverride ?? faceCfg.defaultState;
    const baseState = faceCfg.states[baseName];
    const blinkable = baseState?.blinkable ?? true;
    const isBlinking = blinkable && this.blinkRemaining > 0;

    const layers: Record<string, PuppetFaceLayerSpec | null> = {};
    this.mergeFaceLayers(faceCfg.states, baseName, layers, new Set());
    if (isBlinking && faceCfg.states[faceCfg.blinkState]) {
      // Only apply blinkState's own layers so e.g. angry mouth stays intact
      const blinkDef = faceCfg.states[faceCfg.blinkState]!;
      for (const [slotId, spec] of Object.entries(blinkDef.layers)) {
        if (spec === null) {
          layers[slotId] = null;
        } else if (typeof spec === 'string') {
          layers[slotId] = { sprite: spec };
        } else {
          layers[slotId] = { ...spec };
        }
      }
    }
    if (faceCfg.modifiers) {
      for (const idx of activeModifierIndices) {
        const mod = faceCfg.modifiers[idx];
        if (!mod) continue;
        for (const [slotId, spec] of Object.entries(mod.layers)) {
          if (spec === null) {
            layers[slotId] = null;
          } else if (typeof spec === 'string') {
            layers[slotId] = { sprite: spec };
          } else {
            layers[slotId] = { ...spec };
          }
        }
      }
    }

    const glanceStrength = faceCfg.glance?.strength ?? 0.5;
    const glanceWave = Math.sin(this.stateTime * 1.4);
    const headShake = baseState?.headShake ?? 0;

    return {
      stateName: baseName,
      headShake,
      headShakeOffset: headShake > 0 ? Math.sin(this.stateTime * 28) * headShake : 0,
      headTilt: baseState?.headTilt ?? 0,
      isBlinking,
      glanceOffset: {
        x: Number((glanceWave * glanceStrength).toFixed(3)),
        y: 0,
      },
      layers,
    };
  }

  private mergeFaceLayers(
    states: Record<string, PuppetFaceState>,
    stateName: string,
    out: Record<string, PuppetFaceLayerSpec | null>,
    visited: Set<string>
  ): void {
    if (visited.has(stateName)) return;
    visited.add(stateName);
    const def = states[stateName];
    if (!def) return;
    if (def.inherits) {
      this.mergeFaceLayers(states, def.inherits, out, visited);
    }
    for (const [slotId, spec] of Object.entries(def.layers)) {
      if (spec === null) {
        out[slotId] = null;
      } else if (typeof spec === 'string') {
        out[slotId] = { sprite: spec };
      } else {
        out[slotId] = { ...spec };
      }
    }
  }
}
