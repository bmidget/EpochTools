import type {
  PuppetActionDefinition,
  PuppetActionKeyframe,
  PuppetDefinition,
  PuppetStateName,
} from '../../../shared/src/schemas.ts';
import { type GaitStyle, PuppetRig2D, type PuppetRigPose } from './rig.ts';

export interface ChoreographyEvent {
  t: number;
  type: 'setState' | 'impulse' | 'paperFlip' | 'face' | 'vfx' | 'sfx';
  state?: PuppetStateName;
  part?: 'head' | 'hat' | 'cape' | 'heldWeapon';
  impulse?: number;
  facing?: 1 | -1;
  faceState?: string;
  tag?: string;
}

export interface ChoreographySequence {
  id: string;
  name: string;
  duration: number;
  events: ChoreographyEvent[];
  actionDef: PuppetActionDefinition;
  /** How the Walk state moves in this sequence (default: classic paper waddle). */
  gait?: GaitStyle;
}

export interface SampledChoreographyFrame {
  t: number;
  pose: PuppetRigPose;
  triggeredEvents: ChoreographyEvent[];
}

export class ActionChoreographer {
  public static getPresetSequences(): ChoreographySequence[] {
    return [
      {
        id: 'idle_loop',
        name: 'Idle (Breathing & Blink)',
        duration: 2.0,
        events: [{ t: 0.0, type: 'setState', state: 'Idle' }],
        actionDef: {
          duration: 2.0,
          keys: [{ t: 0.5, lean: 2 }, { t: 1.0 }],
        },
      },
      {
        id: 'walk_loop',
        name: 'Walk (Classic Paper Waddle)',
        duration: 1.4,
        events: [{ t: 0.0, type: 'setState', state: 'Walk' }],
        actionDef: {
          duration: 1.4,
          keys: [{ t: 0.25, swing: 26, lean: -7 }, { t: 0.75, swing: -26, lean: 7 }, { t: 1.0 }],
        },
      },
      {
        id: 'walk_natural',
        name: 'Walk (Natural Stride)',
        duration: 2.1,
        gait: 'natural',
        events: [{ t: 0.0, type: 'setState', state: 'Walk' }],
        actionDef: {
          duration: 1.05,
          keys: [{ t: 0.25, swing: 17, lean: 2.5 }, { t: 0.75, swing: -17, lean: 2.5 }, { t: 1.0 }],
        },
      },
      {
        id: 'run_natural',
        name: 'Run (Natural)',
        duration: 1.36,
        gait: 'run',
        events: [{ t: 0.0, type: 'setState', state: 'Walk' }],
        actionDef: {
          duration: 0.68,
          keys: [{ t: 0.25, swing: 38, elbow: 80, lean: 9 }, { t: 0.75, swing: -38, elbow: 80, lean: 9 }, { t: 1.0 }],
        },
      },
      {
        id: 'jump_cycle',
        name: 'Jump (Crouch -> Rise -> Fall -> Land)',
        duration: 1.0,
        events: [{ t: 0.0, type: 'setState', state: 'Jump' }],
        actionDef: {
          duration: 1.0,
          keys: [{ t: 0.16, crouch: 0.15 }, { t: 0.5, swing: 70 }, { t: 1.0 }],
        },
      },
      {
        id: 'open_treasure_chest',
        name: 'Open Treasure Chest',
        duration: 1.2,
        events: [
          { t: 0.0, type: 'setState', state: 'InteractChest' },
          { t: 0.25, type: 'impulse', part: 'hat', impulse: 95 },
          { t: 0.55, type: 'sfx', tag: 'chest_latch_click' },
          { t: 0.65, type: 'face', faceState: 'menace' },
          { t: 0.7, type: 'vfx', tag: 'loot_sparkle' },
          { t: 1.05, type: 'setState', state: 'Idle' },
        ],
        actionDef: {
          duration: 1.2,
          contact: 0.55,
          arm: 'both',
          layer: 'front',
          keys: [
            { t: 0.2, lean: 14, crouch: 0.04, swing: 40 },
            { t: 0.55, lean: 22, crouch: 0.08, swing: 65, head: 10 },
            { t: 0.85, lean: 8, crouch: 0.02, swing: 25 },
            { t: 1.0 },
          ],
        },
      },
      {
        id: 'bellows_gust',
        name: 'Wind Bellows Gust',
        duration: 0.8,
        events: [
          { t: 0.0, type: 'setState', state: 'Attack' },
          { t: 0.2, type: 'impulse', part: 'cape', impulse: -190 },
          { t: 0.42, type: 'vfx', tag: 'wind_gust' },
          { t: 0.45, type: 'impulse', part: 'heldWeapon', impulse: 240 },
          { t: 0.78, type: 'setState', state: 'Idle' },
        ],
        actionDef: {
          duration: 0.8,
          contact: 0.42,
          lunge: 0.6,
          layer: 'front',
          keys: [
            { t: 0.25, swing: 45, elbow: 55, item: -80, lean: -2 },
            { t: 0.45, swing: 60, elbow: 35, item: -90, itemScale: [0.8, 1.04], lean: 6, shake: 3 },
            { t: 1.0 },
          ],
        },
      },
      {
        id: 'shield_throw',
        name: 'Ricochet Shield Throw',
        duration: 0.95,
        events: [
          { t: 0.0, type: 'setState', state: 'Attack' },
          { t: 0.18, type: 'paperFlip', facing: -1 },
          { t: 0.35, type: 'vfx', tag: 'shield_ricochet' },
          { t: 0.52, type: 'paperFlip', facing: 1 },
          { t: 0.65, type: 'setState', state: 'Defend' },
          { t: 0.92, type: 'setState', state: 'Idle' },
        ],
        actionDef: {
          duration: 0.95,
          contact: 0.35,
          lunge: 0.8,
          arm: 'lead',
          layer: 'front',
          keys: [
            { t: 0.2, swing: -45, lean: -8 },
            { t: 0.4, swing: 95, lean: 14, head: -5 },
            { t: 0.7, swing: 55, elbow: 70, lean: -6 },
            { t: 1.0 },
          ],
        },
      },
      {
        id: 'eavesdrop_perch',
        name: 'Eavesdrop Perch',
        duration: 1.4,
        events: [
          { t: 0.0, type: 'setState', state: 'Walk' },
          { t: 0.45, type: 'setState', state: 'CutsceneEmote' },
          { t: 0.6, type: 'impulse', part: 'head', impulse: 85 },
          { t: 0.9, type: 'paperFlip', facing: -1 },
          { t: 1.35, type: 'setState', state: 'Idle' },
        ],
        actionDef: {
          duration: 1.4,
          contact: 0.6,
          arm: 'off',
          keys: [
            { t: 0.3, crouch: 0.05, lean: 10 },
            { t: 0.7, crouch: 0.09, lean: 16, head: 12 },
            { t: 1.0 },
          ],
        },
      },
      {
        id: 'cutscene_dialogue_emote',
        name: 'Cutscene Dialogue Beat',
        duration: 1.1,
        events: [
          { t: 0.0, type: 'setState', state: 'CutsceneEmote' },
          { t: 0.15, type: 'face', faceState: 'angry' },
          { t: 0.35, type: 'impulse', part: 'hat', impulse: 140 },
          { t: 0.75, type: 'sfx', tag: 'voice_chirp' },
          { t: 1.05, type: 'setState', state: 'Idle' },
        ],
        actionDef: {
          duration: 1.1,
          contact: 0.35,
          keys: [
            { t: 0.25, lean: -4, head: 8, swing: 35 },
            { t: 0.65, lean: 6, head: -4, swing: 50 },
            { t: 1.0 },
          ],
        },
      },
    ];
  }

  public static sampleSequence(
    puppet: PuppetDefinition,
    sequence: ChoreographySequence,
    fps = 30,
    faceOverride?: string
  ): SampledChoreographyFrame[] {
    const rig = new PuppetRig2D(puppet);
    if (sequence.gait) rig.gaitStyle = sequence.gait;
    if (faceOverride) {
      rig.triggerFace(faceOverride, sequence.duration + 1);
    }
    const dt = 1 / Math.max(1, fps);
    const totalSteps = Math.max(1, Math.ceil(sequence.duration * fps));
    const sortedEvents = [...sequence.events].sort((a, b) => a.t - b.t);
    let eventCursor = 0;

    const frames: SampledChoreographyFrame[] = [];
    for (let step = 0; step <= totalSteps; step++) {
      const t = Number((step * dt).toFixed(4));
      const fired: ChoreographyEvent[] = [];

      while (eventCursor < sortedEvents.length && sortedEvents[eventCursor]!.t <= t + 1e-6) {
        const ev = sortedEvents[eventCursor]!;
        eventCursor += 1;
        fired.push(ev);
        if (ev.type === 'setState' && ev.state) {
          rig.setState(ev.state);
        } else if (ev.type === 'impulse' && ev.part && ev.impulse !== undefined) {
          rig.injectImpulse(ev.part, ev.impulse);
        } else if (ev.type === 'paperFlip' && ev.facing) {
          rig.triggerPaperFlip(ev.facing);
        } else if (ev.type === 'face' && ev.faceState) {
          rig.triggerFace(ev.faceState);
        }
      }

      const pose = rig.update(step === 0 ? 0 : dt);
      frames.push({ t, pose, triggeredEvents: fired });
    }

    return frames;
  }

  public static interpolateActionKeys(
    keys: PuppetActionKeyframe[],
    normalizedT: number
  ): PuppetActionKeyframe {
    if (keys.length === 0) return { t: normalizedT };
    const t = Math.max(0, Math.min(1, normalizedT));
    let prev: PuppetActionKeyframe = { t: 0, swing: 0, elbow: 0, lean: 0, crouch: 0, head: 0 };
    for (const k of keys) {
      if (k.t >= t) {
        const span = Math.max(0.0001, k.t - prev.t);
        const alpha = (t - prev.t) / span;
        const lerp = (a = 0, b = 0) => a + (b - a) * alpha;
        return {
          t,
          swing: lerp(prev.swing, k.swing),
          elbow: lerp(prev.elbow, k.elbow),
          lean: lerp(prev.lean, k.lean),
          crouch: lerp(prev.crouch, k.crouch),
          head: lerp(prev.head, k.head),
        };
      }
      prev = k;
    }
    return prev;
  }

  public static exportToPuppetActions(
    puppet: PuppetDefinition,
    sequences: ChoreographySequence[]
  ): PuppetDefinition {
    const actions: Record<string, PuppetActionDefinition | string> = {
      ...(puppet.actions ?? {}),
    };
    for (const seq of sequences) {
      actions[seq.id] = seq.actionDef;
    }
    return {
      ...puppet,
      actions,
    };
  }
}
