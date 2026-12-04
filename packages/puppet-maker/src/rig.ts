import type {
  PaperFlipConfig,
  PuppetDefinition,
  PuppetFaceLayerSpec,
  PuppetFaceState,
  PuppetStateName,
  SpringDamperParams,
} from '../../../shared/src/schemas.ts';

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
  headTilt: number;
  isBlinking: boolean;
  glanceOffset: { x: number; y: number };
  layers: Record<string, PuppetFaceLayerSpec | null>;
}

export interface PuppetRigPose {
  state: PuppetStateName;
  stateTime: number;
  facing: 1 | -1;
  paperFlip: PaperFlipFrame;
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

  constructor(definition: PuppetDefinition) {
    this.definition = definition;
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
    const faceDef = this.definition.face?.states[faceState];
    const currentPriority = this.activeFaceOverride
      ? (this.definition.face?.states[this.activeFaceOverride]?.priority ?? 0)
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

    // Update face timers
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

    const face = this.resolveFaceState();

    return {
      state: this.state,
      stateTime: this.stateTime,
      facing: paperFlip.facing,
      paperFlip,
      parts: {
        torso: { x: primary.torsoX, y: primary.torsoY, rotationDeg: primary.lean, scaleX: 1, scaleY: 1 },
        head: {
          x: primary.torsoX + primary.lean * 0.25,
          y: primary.torsoY - 46,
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
        const stride = Math.sin(t * 8.5);
        return {
          torsoX: 0,
          torsoY: Math.abs(stride) * 4,
          lean: 6,
          leadSwing: stride * 28,
          offSwing: -stride * 28,
          legSwing: stride * 22,
          headTarget: -3,
          capeTarget: -18 - Math.abs(stride) * 10,
          weaponTarget: stride * 12,
        };
      }
      case 'Attack': {
        const lunge = Math.sin(Math.min(1, t / 0.45) * Math.PI);
        return {
          torsoX: lunge * 18,
          torsoY: -lunge * 4,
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
        const breath = Math.sin(t * 2.4);
        return {
          torsoX: 0,
          torsoY: breath * 2,
          lean: breath * 1.5,
          leadSwing: 4 + breath * 3,
          offSwing: -4 - breath * 3,
          legSwing: 0,
          headTarget: breath * 2,
          capeTarget: -4 + breath * 4,
          weaponTarget: breath * 5,
        };
      }
    }
  }

  public resolveFaceState(): ResolvedFaceFrame {
    const faceCfg = this.definition.face;
    if (!faceCfg) {
      return {
        stateName: 'idle',
        headShake: 0,
        headTilt: 0,
        isBlinking: false,
        glanceOffset: { x: 0, y: 0 },
        layers: {},
      };
    }

    const baseName = this.activeFaceOverride ?? faceCfg.defaultState;
    const baseState = faceCfg.states[baseName];
    const blinkable = baseState?.blinkable ?? true;
    const isBlinking = blinkable && this.blinkRemaining > 0;

    const layers: Record<string, PuppetFaceLayerSpec | null> = {};
    this.mergeFaceLayers(faceCfg.states, baseName, layers, new Set());
    if (isBlinking && faceCfg.states[faceCfg.blinkState]) {
      this.mergeFaceLayers(faceCfg.states, faceCfg.blinkState, layers, new Set());
    }

    const glanceStrength = faceCfg.glance?.strength ?? 0.5;
    const glanceWave = Math.sin(this.stateTime * 1.4);

    return {
      stateName: baseName,
      headShake: baseState?.headShake ?? 0,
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
