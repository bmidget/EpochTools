/**
 * Syncs validated Stage Creator & Monument master data from EpochTools into Unity's StreamingAssets.
 * Preserves all Unity `.meta` files.
 *
 * Usage:
 *   bun run sync:unity
 *   bun scripts/sync-to-unity.ts --target /path/to/EpochDeckbuilder/Assets/StreamingAssets/Campaigns/BaseCampaign
 */
import fs from 'node:fs';
import path from 'node:path';
import { validateStage } from '../packages/stage-creator/src/stageModel.ts';
import { StageStore } from '../packages/stage-creator/src/stageStore.ts';

const args = process.argv.slice(2);
const targetIdx = args.indexOf('--target');
const force = args.includes('--force');

const epochToolsRoot = path.resolve(import.meta.dirname, '..');
const srcCampaignDir = path.join(epochToolsRoot, 'data', 'master', 'BaseCampaign');
const defaultUnityTarget = path.resolve(epochToolsRoot, '..', 'EpochDeckbuilder', 'Assets', 'StreamingAssets', 'Campaigns', 'BaseCampaign');
const dstCampaignDir = targetIdx >= 0 && args[targetIdx + 1] ? path.resolve(args[targetIdx + 1]!) : defaultUnityTarget;

if (!fs.existsSync(dstCampaignDir)) {
  console.error(`[sync:unity] Target directory not found: ${dstCampaignDir}`);
  process.exit(1);
}

// 1. Validate all production stages before syncing
const store = new StageStore(epochToolsRoot);
const defs = store.loadDefinitions();
const refs = store.loadRefs();
const errors: string[] = [];

for (const id of store.ids()) {
  const stage = store.load(id);
  if (stage.status !== 'production') continue;
  const v = validateStage(stage, defs, refs);
  for (const e of v.errors) errors.push(`${id}: ${e.path} — ${e.message}`);
}

if (errors.length > 0 && !force) {
  console.error(`[sync:unity] Blocked by ${errors.length} validation error(s) (pass --force to override):`);
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

let updated = 0;
let unchanged = 0;

function syncFile(srcFile: string, dstFile: string): void {
  if (!fs.existsSync(srcFile)) return;
  const srcBuf = fs.readFileSync(srcFile);
  fs.mkdirSync(path.dirname(dstFile), { recursive: true });
  if (fs.existsSync(dstFile) && fs.readFileSync(dstFile).equals(srcBuf)) {
    unchanged++;
    return;
  }
  fs.writeFileSync(dstFile, srcBuf);
  updated++;
  console.log(`  updated: ${path.relative(dstCampaignDir, dstFile)}`);
}

function syncJsonDir(relDir: string): void {
  const srcDir = path.join(srcCampaignDir, relDir);
  const dstDir = path.join(dstCampaignDir, relDir);
  if (!fs.existsSync(srcDir)) return;
  for (const f of fs.readdirSync(srcDir).filter((x) => x.endsWith('.json')).sort()) {
    syncFile(path.join(srcDir, f), path.join(dstDir, f));
  }
}

console.log(`[sync:unity] ${srcCampaignDir}\n          -> ${dstCampaignDir}`);

// 2. Sync top-level campaign stage/monument metadata
for (const topFile of ['stage-definitions.json', 'monuments.json', 'towns.json', 'foliage.json']) {
  syncFile(path.join(srcCampaignDir, topFile), path.join(dstCampaignDir, topFile));
}

// 3. Sync stages/*.json and towns/*.json (leaves Unity .meta files untouched)
syncJsonDir('stages');
syncJsonDir('towns');

console.log(`[sync:unity] Done — ${updated} updated, ${unchanged} unchanged.`);
