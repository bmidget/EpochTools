import type { PuppetRigNodeData } from '../../../../shared/src/schemas.ts';

/**
 * Rig sanity checks (docs/puppets/decisions.md D32) — pure, DOM-free, shared by the studio and the
 * tests. They catch what a bad cut leaves behind in the rig: a limb segment whose bone points the
 * wrong way (a forearm pointing up while its upper arm hangs down), bones with no measurable
 * width (garments can't be resized to them), a torso whose pivot sits below the hips (the body
 * swings around a point between the thighs), hands without a grip node.
 */

export interface RigCheck {
  level: 'bad' | 'warn';
  view: string;
  node?: string;
  text: string;
}

type Motion = { type?: string; chain?: string; side?: string; segment?: number };

const motionOf = (n: PuppetRigNodeData): Motion => (n.motion ?? {}) as Motion;

function angleDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

export function checkRigView(nodes: PuppetRigNodeData[], view = 'front'): RigCheck[] {
  const out: RigCheck[] = [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const limbs = nodes.filter((n) => n.sprite && motionOf(n).type === 'limb');
  const seg = (chain: string, side: string, k: number) => limbs.find((n) => motionOf(n).chain === chain && motionOf(n).side === side && (motionOf(n).segment ?? 0) === k);
  for (const chain of ['arm', 'leg']) {
    for (const side of ['l', 'r']) {
      // upper → mid (and mid → hand for arms): bones of one limb point roughly the same way at rest
      const pairs: Array<[number, number]> = chain === 'arm' ? [[0, 1], [1, 2]] : [[0, 1]];
      for (const [a, b] of pairs) {
        const p = seg(chain, side, a);
        const c = seg(chain, side, b);
        if (!p || !c || p.axis == null || c.axis == null) continue;
        const d = angleDiff(p.axis, c.axis);
        if (d > 75) {
          out.push({ level: 'bad', view, node: c.id, text: `${c.id} points ${Math.round(d)}° away from ${p.id} at rest — the cut between them is probably wrong (check the seams around ${p.id}).` });
        }
      }
      for (const k of [0, 1]) {
        const n = seg(chain, side, k);
        if (n && n.length && !(n.width && n.width > 0)) out.push({ level: 'warn', view, node: n.id, text: `${n.id} has no measurable width — garments can't be resized to it.` });
      }
    }
  }
  const torso = byId.get('torso');
  const hips = ['leg_l', 'leg_r'].map((id) => byId.get(id)).filter((n): n is PuppetRigNodeData => !!n);
  if (torso && hips.length && torso.length) {
    const hipY = Math.min(...hips.map((h) => h.y));
    if (torso.y < hipY - torso.length * 0.15) {
      out.push({ level: 'warn', view, node: 'torso', text: `The torso's pivot sits ${Math.round(hipY - torso.y)} px below the hips — leaning swings the body around a point between the thighs. Move the torso pivot up to the pelvis.` });
    }
  }
  for (const side of ['l', 'r']) {
    const hand = seg('arm', side, 2) ?? seg('arm', side, 1) ?? seg('arm', side, 0);
    if (hand && !byId.get(`hand_${side}`)) out.push({ level: 'warn', view, node: hand.id, text: `No grip node hand_${side}: items can't be held in that hand.` });
  }
  return out;
}

/** Checks every view of a rig. */
export function checkRig(rig: { views?: Record<string, { nodes: PuppetRigNodeData[] }> } | null | undefined): RigCheck[] {
  if (!rig?.views) return [];
  return Object.entries(rig.views).flatMap(([v, data]) => checkRigView(data?.nodes ?? [], v));
}
