/**
 * Exports procedural cardboard foliage cutouts from stage-studio (`cardboardShapes.ts`)
 * as tight-trimmed RGBA PNGs directly into EpochDeckbuilder's `Assets/Resources/Foliage/`.
 *
 * Run: bun run packages/stage-studio/src/exportFoliage.ts [foliageJsonPath] [resourcesRoot]
 */
import fs from 'node:fs';
import path from 'node:path';
import { encodePng } from '../../puppet-maker/src/spriteImport/raster.ts';
import { buildCardDesign, cutoutPalette } from './cardboardShapes.ts';
import { rasterizeDesign } from './rasterDesign.ts';

function main() {
  const foliagePath = process.argv[2] ?? '/Users/bmidget/Games/EpochTools/data/master/BaseCampaign/foliage.json';
  const resourcesRoot = process.argv[3] ?? '/Users/bmidget/Games/EpochDeckbuilder/Assets/Resources';
  const config = JSON.parse(fs.readFileSync(foliagePath, 'utf8')) as { cutouts: Array<Record<string, unknown>> };

  let exported = 0;
  for (const cut of config.cutouts) {
    const sprite = String(cut.sprite ?? '');
    if (!sprite) continue;
    const design = buildCardDesign(cut);
    const { data, width, height } = rasterizeDesign(cutoutPalette(cut) as unknown as Record<string, unknown>, design, 256);
    const outPath = path.join(resourcesRoot, `${sprite}.png`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const png = encodePng({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
    fs.writeFileSync(outPath, png);
    exported++;
  }
  console.log(`Exported ${exported} tight-trimmed cardboard foliage PNGs to ${resourcesRoot}`);
}

main();
