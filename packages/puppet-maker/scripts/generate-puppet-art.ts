/**
 * Regenerates the built-in puppet art and its JSON definitions under data/master/Sprites:
 *   FaceParts/face_sets.json + FaceParts/<set>/<expression>.png   (eyes / noses / mouths)
 *   Props/props.json + Props/<prop>/*.png                          (treasure chest, door)
 *   Items/iron_sword/{front,back}.png                               (reference sword)
 *
 *   node packages/puppet-maker/scripts/generate-puppet-art.ts [repoRoot]
 *
 * The art is drawn in code (src/art/*.ts) so it can be reviewed, tweaked and extended like any
 * other source file; the PNGs are build outputs checked in for the game engine.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FaceSetsFile, PropsFile } from '../../../shared/src/schemas.ts';
import { builtinFaceSets } from '../src/art/faceParts.ts';
import { chestSprites, doorSprites, swordSprites } from '../src/art/props.ts';
import { encodePng } from '../src/spriteImport/raster.ts';

const root = path.resolve(process.argv[2] ?? process.cwd());
const sprites = path.join(root, 'data', 'master', 'Sprites');

function writePng(rel: string, img: Parameters<typeof encodePng>[0]): void {
  const file = path.join(sprites, `${rel}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, encodePng(img));
}

// Face library
const sets = builtinFaceSets();
for (const s of sets) for (const [variant, img] of Object.entries(s.images)) writePng(`${s.def.spriteRoot}/${variant}`, img);
const faceFile: FaceSetsFile = { sets: sets.map((s) => s.def) };
fs.writeFileSync(path.join(sprites, 'FaceParts', 'face_sets.json'), JSON.stringify(faceFile, null, 2) + '\n');

// Props + reference sword
const sword = swordSprites();
for (const s of [...sword.sprites, ...chestSprites(), ...doorSprites()]) writePng(s.path, s.image);

const props: PropsFile & { items: unknown[] } = {
  props: [
    {
      id: 'treasure_chest',
      name: 'Treasure Chest',
      kind: 'chest',
      size: [0.95, 0.6],
      sprites: { base: 'Props/treasure_chest/base', inside: 'Props/treasure_chest/inside', lid: 'Props/treasure_chest/lid' },
      // the lid's front lip: closed on the latch, open above and behind the chest (see ui/props.js)
      handle: [0, 0.56],
      handleOpen: [-0.02, 0.81],
      // over the legs and body, under the hands that open it
      layer: 'between',
    },
    {
      id: 'wooden_door',
      name: 'Wooden Door',
      kind: 'door',
      size: [1.75, 2.85],
      sprites: { frame: 'Props/wooden_door/frame', light: 'Props/wooden_door/light', panel: 'Props/wooden_door/panel' },
      // the ring handle; the panel swings away on its left hinge (ui/props.js: width × (1 − 0.82p))
      // (panel art: ring at 180, 238 of 220 × 380; doorway 1.203 units wide from x = −0.602)
      handle: [0.38, 0.78],
      handleOpen: [-0.43, 0.78],
      layer: 'behind',
    },
  ],
  // Reference held items for previewing the item animations (the game maps its own items by grip).
  items: [
    {
      id: 'iron_sword',
      name: 'Iron Sword (reference)',
      grip: 'one_hand_blade',
      held: {
        height: 0.95,
        hold: 'hang',
        views: {
          front: { sprite: 'Items/iron_sword/front', grip: sword.grip },
          back: { sprite: 'Items/iron_sword/back', grip: sword.grip },
        },
      },
    },
  ],
};
fs.writeFileSync(path.join(sprites, 'Props', 'props.json'), JSON.stringify(props, null, 2) + '\n');

console.log(`Wrote ${sets.length} face sets, 2 props and the reference sword under ${path.relative(root, sprites)}`);
