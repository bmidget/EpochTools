import fs from 'node:fs';
import path from 'node:path';

/**
 * Phosphor icons (https://phosphoricons.com, MIT) used by the Narrative Sim UI.
 *
 * The SVGs come from the `@phosphor-icons/core` package and are inlined into the page,
 * so they inherit `currentColor` and can be placed inside the interaction-map SVG.
 * If the package is not installed the UI still works, just without icons.
 */
export const ICON_NAMES = [
  // biomes
  'tree-evergreen', 'cactus', 'mountains', 'snowflake', 'globe-hemisphere-west',
  // places & people
  'house-line', 'cloud-fog', 'eye', 'user', 'user-circle', 'chat-circle-dots', 'warning',
  'bank', 'dice-five', 'arrows-clockwise', 'ear', 'sword',
  // items, memory, goals
  'key', 'cards', 'flag', 'scroll', 'seal-check', 'fingerprint', 'skull', 'hash',
  // time & navigation
  'hourglass', 'infinity', 'fast-forward', 'arrow-counter-clockwise', 'arrow-clockwise',
  'arrow-right', 'caret-right', 'arrows-out-simple', 'arrows-in-simple',
  // status & misc
  'check-circle', 'x-circle', 'lock', 'lock-key-open', 'hand-tap', 'question', 'sparkle',
  'flask', 'copy', 'shield-check', 'compass', 'map-trifold', 'clock-counter-clockwise',
  'graph', 'path', 'lightbulb',
  // inspector & editing
  'info', 'pencil-simple', 'trash', 'plus', 'floppy-disk', 'x', 'arrow-left', 'arrow-u-up-left', 'magnifying-glass', 'push-pin', 'brackets-curly',
] as const;

export type IconName = (typeof ICON_NAMES)[number];
export type IconWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';

function findAssetsDir(startDir: string): string | null {
  let dir = path.resolve(startDir);
  for (;;) {
    const candidate = path.join(dir, 'node_modules', '@phosphor-icons', 'core', 'assets');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

let warned = false;

/** Reads the given Phosphor icons as SVG strings keyed by name (missing icons are skipped). */
export function loadPhosphorIcons(
  repoRoot = process.cwd(),
  names: readonly string[] = ICON_NAMES,
  weight: IconWeight = 'bold'
): Record<string, string> {
  const assets = findAssetsDir(repoRoot);
  if (!assets) {
    if (!warned) {
      console.warn('[narrative-sim] @phosphor-icons/core not found; run `npm install` to enable icons.');
      warned = true;
    }
    return {};
  }
  const icons: Record<string, string> = {};
  for (const name of names) {
    const file = path.join(assets, weight, weight === 'regular' ? `${name}.svg` : `${name}-${weight}.svg`);
    if (fs.existsSync(file)) icons[name] = fs.readFileSync(file, 'utf8').trim();
  }
  return icons;
}
