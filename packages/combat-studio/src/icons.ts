/**
 * Phosphor icons (https://phosphoricons.com) for the Combat Studio UI.
 *
 * Icons come from the `@phosphor-icons/core` package's raw SVG assets and are
 * inlined into the page, so the studio keeps working fully offline (no icon
 * font or CDN). Every SVG uses `fill="currentColor"`, so CSS `color` tints it.
 * If the package is not installed, missing icons are simply omitted and the
 * client falls back to text glyphs.
 */
import fs from 'node:fs';
import path from 'node:path';

export type PhosphorWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';

/** Icons used by the Interactive Arena. */
export const ARENA_ICON_NAMES = [
  'prohibit',
  'caret-left',
  'caret-right',
  'caret-double-left',
  'lightning',
  'thermometer-cold',
  'crosshair',
  'dice-five',
  'skull',
  'lock',
  'arrow-fat-right',
  'hourglass',
] as const;

export function phosphorAssetsDir(repoRoot: string): string {
  return path.join(repoRoot, 'node_modules', '@phosphor-icons', 'core', 'assets');
}

/** Reads the requested icons as inline SVG strings, keyed by icon name. */
export function loadPhosphorIcons(
  repoRoot: string,
  names: readonly string[],
  weight: PhosphorWeight = 'bold'
): Record<string, string> {
  const dir = path.join(phosphorAssetsDir(repoRoot), weight);
  const suffix = weight === 'regular' ? '' : `-${weight}`;
  const icons: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of names) {
    if (!/^[a-z0-9-]+$/.test(name)) continue;
    const file = path.join(dir, `${name}${suffix}.svg`);
    if (fs.existsSync(file)) {
      icons[name] = fs.readFileSync(file, 'utf8').trim();
    } else {
      missing.push(name);
    }
  }
  if (missing.length > 0) {
    console.warn(
      `[icons] Phosphor icons not found (${missing.join(', ')}). Run \`bun install\` to install @phosphor-icons/core; using text fallbacks.`
    );
  }
  return icons;
}

/** Serialises data for safe embedding inside an inline <script>. */
export function toInlineScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
