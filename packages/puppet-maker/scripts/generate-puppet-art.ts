/**
 * Regenerates the built-in puppet art and its JSON definitions under data/master/Sprites:
 *   FaceParts/face_sets.json + FaceParts/<set>/<expression>.png   (eyes / noses / mouths)
 *   Props/props.json + Props/<prop>/*.png                          (treasure chest, door)
 *   Items/iron_sword/{front,back}.png                               (reference sword, painted style)
 *   Props/props.json → items                                       (held item profiles: sword, bellows, spinner, shield)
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
  // Held item profiles for previewing item animations (docs/puppets/animation-clips.md#held-items).
  // The game maps its own items by grip type; campaign items (bellows, spinner, shield) get a
  // profile here so the studio can hold them: grip point, main axis, layer relative to the hand.
  items: [
    {
      id: 'iron_sword',
      name: 'Iron Sword (reference)',
      grip: 'one_hand_blade',
      held: {
        height: 0.95,
        hold: 'thrust',
        // the blade points up from the grip; the fist closes over the leather grip
        axis: 90,
        layer: 'grip',
        views: {
          front: { sprite: 'Items/iron_sword/front', grip: sword.grip },
          back: { sprite: 'Items/iron_sword/back', grip: sword.grip },
        },
      },
    },
    {
      id: 'wind_bellows',
      name: 'Wind Bellows',
      grip: 'tool',
      held: {
        height: 0.6,
        hold: 'hang',
        // held by the right handle; the body (and the nozzle) hangs away from the hand
        axis: -98,
        layer: 'grip',
        views: {
          front: { sprite: 'Items/wind_bellows/front', grip: [238, 70] },
          back: { sprite: 'Items/wind_bellows/back', grip: [245, 80] },
        },
      },
    },
    {
      id: 'clockwork_spinner',
      name: 'Clockwork Spinner',
      grip: 'device',
      held: {
        height: 0.7,
        hold: 'raise',
        // held by the handle under the dial; the device stands up from the fist
        axis: 90,
        layer: 'grip',
        views: {
          front: { sprite: 'Items/clockwork_spinner/front', grip: [250, 432] },
          back: { sprite: 'Items/clockwork_spinner/back', grip: [188, 432] },
        },
      },
    },
    {
      id: 'ricochet_shield',
      name: 'Ricochet Shield',
      grip: 'shield',
      held: {
        height: 0.8,
        hold: 'brace',
        // strapped to the forearm: the straps run along the hand's axis; the face covers the hand
        // seen from the front, the arm passes in front of the straps seen from behind
        axis: 0,
        layer: 'over',
        views: {
          front: { sprite: 'Items/ricochet_shield/front', grip: [230, 229], layer: 'over' },
          back: { sprite: 'Items/ricochet_shield/back', grip: [231, 229], layer: 'under' },
        },
      },
    },
  ],
};
fs.writeFileSync(path.join(sprites, 'Props', 'props.json'), JSON.stringify(props, null, 2) + '\n');

console.log(`Wrote ${sets.length} face sets, 2 props, the reference sword and ${props.items.length} held item profiles under ${path.relative(root, sprites)}`);
