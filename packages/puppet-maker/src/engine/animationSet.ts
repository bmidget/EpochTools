import type {
  AnimationClip,
  AnimationSetFile,
  AnimationSetSlot,
  PuppetDefinition,
} from '../../../../shared/src/schemas.ts';

/**
 * The "ideal animation set" (docs/puppets/animation-set.md): named slots the game asks for
 * (idle, walk, open_door, sword_slash …). Each slot is filled by an authored clip or a procedural
 * preset; a puppet can pick its own clip per slot (`puppet.animations`). This module resolves what
 * a puppet will actually play for each slot and reports gaps.
 */

export type SlotStatus = 'clip' | 'procedural' | 'fallback' | 'missing';

export interface SlotCoverage {
  slot: string;
  name: string;
  category: string;
  required: boolean;
  status: SlotStatus;
  /** Clip id or procedural preset id that will play. */
  plays: string | null;
  /** Where it comes from: the puppet's own choice, the library default, or a fallback slot. */
  via: 'puppet' | 'default' | 'fallback' | null;
  issues: string[];
}

export interface CoverageReport {
  puppet: string;
  slots: SlotCoverage[];
  summary: { total: number; covered: number; fallback: number; missing: number; requiredMissing: string[] };
}

/** What plays for a slot (following fallbacks at most 4 deep). */
export function resolveSlot(
  puppet: Pick<PuppetDefinition, 'animations'>,
  set: AnimationSetFile,
  clips: AnimationClip[],
  slotId: string
): { slot: AnimationSetSlot | null; plays: string | null; source: 'clip' | 'procedural' | null; via: SlotCoverage['via'] } {
  const byId = new Map(set.slots.map((s) => [s.id, s]));
  const clipIds = new Set(clips.map((c) => c.id));
  const first = byId.get(slotId) ?? null;
  let cur = first;
  for (let depth = 0; cur && depth < 5; depth++) {
    const own = puppet.animations?.[cur.id];
    if (own && clipIds.has(own)) return { slot: first, plays: own, source: 'clip', via: depth ? 'fallback' : 'puppet' };
    if (cur.source === 'procedural') return { slot: first, plays: cur.default, source: 'procedural', via: depth ? 'fallback' : 'default' };
    if (clipIds.has(cur.default)) return { slot: first, plays: cur.default, source: 'clip', via: depth ? 'fallback' : 'default' };
    cur = cur.fallback ? (byId.get(cur.fallback) ?? null) : null;
  }
  return { slot: first, plays: null, source: null, via: null };
}

export function coverageReport(puppet: PuppetDefinition, set: AnimationSetFile, clips: AnimationClip[]): CoverageReport {
  const clipById = new Map(clips.map((c) => [c.id, c]));
  const slots: SlotCoverage[] = set.slots.map((s) => {
    const r = resolveSlot(puppet, set, clips, s.id);
    const issues: string[] = [];
    let status: SlotStatus = r.plays ? (r.via === 'fallback' ? 'fallback' : r.source === 'procedural' ? 'procedural' : 'clip') : 'missing';
    const clip = r.source === 'clip' && r.plays ? clipById.get(r.plays) : undefined;
    if (clip && r.via !== 'fallback') {
      for (const m of s.markers ?? []) {
        if (!(clip.markers ?? []).some((x) => x.type === m)) issues.push(`clip "${clip.id}" has no "${m}" marker`);
      }
      if (s.view && s.view !== 'any' && clip.view && clip.view !== 'any' && clip.view !== s.view) issues.push(`clip is authored for the ${clip.view} view; the slot expects ${s.view}`);
      if (s.loop !== clip.loop) issues.push(`slot ${s.loop ? 'loops' : 'plays once'} but the clip ${clip.loop ? 'loops' : 'plays once'}`);
    }
    if (status === 'missing' && !s.required) status = 'missing';
    return { slot: s.id, name: s.name, category: s.category, required: s.required, status, plays: r.plays, via: r.via, issues };
  });
  const covered = slots.filter((s) => s.status === 'clip' || s.status === 'procedural').length;
  const fallback = slots.filter((s) => s.status === 'fallback').length;
  const missing = slots.filter((s) => s.status === 'missing');
  return {
    puppet: puppet.id,
    slots,
    summary: {
      total: slots.length,
      covered,
      fallback,
      missing: missing.length,
      requiredMissing: missing.filter((s) => s.required).map((s) => s.slot),
    },
  };
}

export function validateAnimationSet(set: AnimationSetFile, clips: AnimationClip[], presetIds: string[]): string[] {
  const errs: string[] = [];
  const ids = new Set<string>();
  const clipIds = new Set(clips.map((c) => c.id));
  for (const s of set.slots) {
    if (ids.has(s.id)) errs.push(`duplicate slot "${s.id}"`);
    ids.add(s.id);
    if (s.source === 'clip' && !clipIds.has(s.default)) errs.push(`${s.id}: default clip "${s.default}" does not exist`);
    if (s.source === 'procedural' && !presetIds.includes(s.default)) errs.push(`${s.id}: procedural preset "${s.default}" does not exist`);
    if (!s.description || !s.why) errs.push(`${s.id}: description and why are required (they document the set)`);
  }
  for (const s of set.slots) if (s.fallback && !ids.has(s.fallback)) errs.push(`${s.id}: fallback "${s.fallback}" is not a slot`);
  return errs;
}
