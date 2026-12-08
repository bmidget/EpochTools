/**
 * Renders a puppet to a PNG contact sheet with the studio's own renderer (ui/renderer.js) and
 * player (ui/playback.js), in Node, through a small software canvas (scripts/lib/softCanvas.ts).
 * Use it to review clips, stress poses, outfits and held items without a browser.
 *
 *   node packages/puppet-maker/scripts/render-puppet.ts --puppet pg_ai_layers_mxc53jt6 \
 *        [--clips idle,sword_slash | all | stress | rest | preset:walk_natural[:frames]] [--views front,back] [--item iron_sword]
 *        [--offhand ricochet_shield] [--size 300] [--cols 8] [--out /tmp/puppet.png]
 *
 * Each clip contributes one tile per stop (the pose as it is reached); `stress` renders a set of
 * extreme poses; `rest` the rest pose. The tile legend is printed to stdout.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DataRepository } from '../../../shared/src/repository.ts';
import { loadPuppetAssets } from '../../../shared/src/puppetAssets.ts';
import type { AnimationClip, PuppetDefinition } from '../../../shared/src/schemas.ts';
import { resolveOutfit } from '../src/engine/layers.ts';
import { clipTiming } from '../src/engine/clips.ts';
import { encodePng, createImage } from '../src/spriteImport/raster.ts';
import { SoftCanvas, installSoftCanvasGlobals, spriteResolver } from './lib/softCanvas.ts';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i]!;
  if (a.startsWith('--')) args.set(a.slice(2), process.argv[i + 1] && !process.argv[i + 1]!.startsWith('--') ? process.argv[++i]! : 'true');
}
const root = path.resolve(args.get('root') ?? process.cwd());
installSoftCanvasGlobals(spriteResolver(root));
const { drawClipScene } = await import('../ui/scene.js');
const { Player } = await import('../ui/playback.js');
const { ActionChoreographer } = await import('../src/choreographer.ts');

const { STRESS_CLIPS } = (await import('../ui/stress.js')) as { STRESS_CLIPS: AnimationClip[] };

function main(): void {
  const repo = new DataRepository(root);
  const assets = loadPuppetAssets(repo, 'merged');
  const bundle = repo.loadScope('merged');
  const id = args.get('puppet') ?? 'pg_ai_layers_mxc53jt6';
  const puppet = bundle.puppets.puppets.find((p) => p.id === id) as PuppetDefinition | undefined;
  if (!puppet?.rig) throw new Error(`puppet ${id} not found (or has no inline rig)`);
  const garments = resolveOutfit(puppet, assets.wardrobe).garments;
  const views = (args.get('views') ?? 'front,back').split(',') as Array<'front' | 'back'>;
  const clipArg = args.get('clips') ?? 'stress';
  let clips: AnimationClip[] = [];
  const presets: Array<{ id: string; preset: unknown; frames: number }> = [];
  for (const c of clipArg.split(',')) {
    if (c.startsWith('preset:')) {
      // procedural preset (walk / run …): `preset:walk_natural` or `preset:walk_natural:8` (frames)
      const [, pid, n] = c.split(':');
      const preset = ActionChoreographer.getPresetSequences().find((x) => x.id === pid);
      if (!preset) throw new Error(`preset ${pid} not found`);
      presets.push({ id: pid!, preset: { id: preset.id, name: preset.name, duration: preset.duration, gait: preset.gait ?? null, events: preset.events }, frames: Number(n ?? 6) });
      continue;
    }
    if (c === 'all') clips.push(...assets.clips);
    else if (c === 'stress') clips.push(...STRESS_CLIPS);
    else if (c === 'rest') clips.push({ id: 'rest', name: 'rest', category: 'stress', loop: false, view: 'any', idle: 0, stops: [{ move: 0, hold: 0.1, pose: {} }] } as AnimationClip);
    else {
      const found = assets.clips.find((x) => x.id === c) ?? STRESS_CLIPS.find((x) => x.id === c);
      if (!found) throw new Error(`clip ${c} not found`);
      clips.push(found);
    }
  }
  const items = [...assets.heldItems, ...bundle.items.items.filter((i) => (i as { held?: unknown }).held)] as Array<{ id: string; grip?: string; held?: unknown }>;
  const itemById = (iid: string | undefined) => (iid ? items.find((i) => i.id === iid) ?? null : null);
  const size = Number(args.get('size') ?? 300);
  const tiles: Array<{ label: string; img: ReturnType<SoftCanvas['toImage']> }> = [];
  const onlyStops = args.get('stops');
  for (const clip of clips) {
    const timing = clipTiming(clip);
    const times = clip.stops.map((_, i) => timing.arrive[i]!);
    const picks = onlyStops ? onlyStops.split(',').map(Number).filter((i) => i < times.length) : times.map((_, i) => i);
    for (const view of views) {
      if (clip.view && clip.view !== 'any' && args.get('asAuthored') === 'true' && clip.view !== view) continue;
      for (const i of picks) {
        const c = new SoftCanvas(size, Math.round(size * 1.25));
        const ctx = c.getContext();
        ctx.fillStyle = args.get('bg') ?? '#d9dde3';
        ctx.fillRect(0, 0, c.width, c.height);
        const item = itemById(args.get('item')) ?? (clip.requires?.item ? items.find((x) => x.grip === clip.requires!.item || (clip.requires!.item === 'any' && x.id === 'iron_sword')) ?? null : null);
        const offhand = itemById(args.get('offhand')) ?? ((clip.requires as { offhand?: string } | undefined)?.offhand ? items.find((x) => x.grip === (clip.requires as { offhand?: string }).offhand) ?? null : null);
        drawClipScene(ctx, {
          puppet,
          clip: clip.id === 'rest' ? null : clip,
          t: times[i]! + 1e-3,
          view,
          garments,
          faceSets: assets.faceSets,
          props: assets.props,
          item,
          offhand,
          width: c.width,
          height: c.height,
          settle: true,
        });
        tiles.push({ label: `${clip.id} #${i + 1} ${view}`, img: c.toImage() });
      }
    }
  }
  for (const pr of presets) {
    for (const view of views) {
      const player = new Player(puppet, { kind: 'preset', preset: pr.preset }, { view });
      const dur = (pr.preset as { duration: number }).duration;
      let t = 0;
      player.step(0);
      for (let f = 0; f < pr.frames; f++) {
        const target = 0.4 + (dur * f) / pr.frames; // settle the springs first
        let out = player.step(0);
        while (t < target) {
          out = player.step(1 / 30);
          t += 1 / 30;
        }
        const c = new SoftCanvas(size, Math.round(size * 1.25));
        const ctx = c.getContext();
        ctx.fillStyle = args.get('bg') ?? '#d9dde3';
        ctx.fillRect(0, 0, c.width, c.height);
        const item = itemById(args.get('item'));
        drawClipScene(ctx, { puppet, clip: null, t, frame: out.frame, view, garments, faceSets: assets.faceSets, props: assets.props, item, width: c.width, height: c.height });
        tiles.push({ label: `${pr.id} f${f + 1} ${view}`, img: c.toImage() });
      }
    }
  }
  const cols = Math.min(tiles.length, Number(args.get('cols') ?? 8));
  const rows = Math.ceil(tiles.length / cols);
  const tw = tiles[0]!.img.width;
  const th = tiles[0]!.img.height;
  const sheet = createImage(cols * tw, rows * th);
  tiles.forEach((t, k) => {
    const ox = (k % cols) * tw;
    const oy = Math.floor(k / cols) * th;
    for (let y = 0; y < th; y++) sheet.data.set(t.img.data.subarray(y * tw * 4, (y + 1) * tw * 4), ((oy + y) * sheet.width + ox) * 4);
  });
  const out = args.get('out') ?? path.join('/tmp', `${id}.png`);
  fs.writeFileSync(out, encodePng(sheet, true));
  tiles.forEach((t, k) => console.log(`${String(k + 1).padStart(3)}  r${Math.floor(k / cols) + 1}c${(k % cols) + 1}  ${t.label}`));
  console.log(`→ ${out}`);
}

main();
