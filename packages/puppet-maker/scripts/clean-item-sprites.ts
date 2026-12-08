/**
 * Peels the white die-cut ("sticker") border the image generator left around held item sprites,
 * so items sit in a character's hand like painted parts (docs/puppets/decisions.md D35).
 *
 *   node packages/puppet-maker/scripts/clean-item-sprites.ts [repoRoot] [itemId …]
 *
 * Default items: wind_bellows, clockwork_spinner, ricochet_shield. Idempotent (a second run finds
 * no white border left). The original sheets stay in Items/<id>_sheet.jpg.
 */
import fs from 'node:fs';
import path from 'node:path';
import { peelWhiteBorder } from '../src/spriteImport/background.ts';
import { decodePng, encodePng } from '../src/spriteImport/raster.ts';

const root = path.resolve(process.argv[2] ?? process.cwd());
const ids = process.argv.slice(3).length ? process.argv.slice(3) : ['wind_bellows', 'clockwork_spinner', 'ricochet_shield'];
for (const id of ids) {
  for (const view of ['front', 'back']) {
    const file = path.join(root, 'data', 'master', 'Sprites', 'Items', id, `${view}.png`);
    if (!fs.existsSync(file)) continue;
    const img = decodePng(new Uint8Array(fs.readFileSync(file)));
    const n = peelWhiteBorder(img, 10);
    if (n) fs.writeFileSync(file, encodePng(img));
    console.log(`${id}/${view}: ${n} white border px removed`);
  }
}
