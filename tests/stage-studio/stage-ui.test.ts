import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { createStageStudioServer } from '../../packages/stage-studio/src/server.ts';
import { Browser, findChrome, type Page } from '../helpers/cdp.ts';

/**
 * End-to-end UI tests: headless Chrome drives the Stage Studio workbench against a temporary copy
 * of data/. Skipped (not failed) when no Chrome / Chromium is installed; set CHROME_PATH to one.
 */

interface Env {
  root: string;
  base: string;
  browser: Browser;
  page: Page;
  close: () => Promise<void>;
}
let env: Env | null = null;
const SKIP = 'No Chrome / Chromium found (set CHROME_PATH to run the UI tests).';
const pgFile = () => path.join(env!.root, 'data', 'playground', 'stage', 'foliage.json');

function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip(SKIP);
  return false;
}

const S = 'window.__stageStudio';
const P = `${S}.preview.debugState()`;
/** Sets the number input of the field bound to `p` and fires `input`. */
async function setField(page: Page, p: string, value: string) {
  const sel = `.field[data-path="${p}"] input.num, .field[data-path="${p}"] input.hex, .field[data-path="${p}"] input.text`;
  await page.waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, `field ${p}`);
  await page.type(sel, value);
}
const stats = (page: Page) => page.eval<{ total: number; perLayer: Record<string, number>; perCutout: Record<string, number> }>(`${S}.preview.stats()`);
/** Lets the preview run a few frames. */
const frames = (page: Page, n = 4) => page.eval(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);

describe('Stage Studio UI (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    fs.rmSync(path.join(root, 'data', 'playground', 'stage'), { recursive: true, force: true });
    const server = createStageStudioServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const browser = await Browser.launch(exe, { width: 1600, height: 1000 });
    const page = await browser.newPage({ width: 1600, height: 1000 });
    env = {
      root, base: `http://127.0.0.1:${addr.port}/`, browser, page,
      close: async () => {
        await browser.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        fs.rmSync(root, { recursive: true, force: true });
      },
    };
    await page.goto(env.base);
    await page.eval('sessionStorage.clear(); localStorage.clear()');
    await page.goto(env.base);
    await page.waitFor(`${S} && ${S}.state.work && ${S}.preview.stats().total > 0`, 'workbench ready');
  });
  after(async () => { if (env) await env.close(); });

  it('renders the 2.5D preview and the three editing sections', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await frames(page, 6);
    const varied = await page.eval<number>(`(() => {
      const c = document.getElementById('stage-canvas'); const g = c.getContext('2d');
      const d = g.getImageData(0, 0, c.width, c.height).data; const seen = new Set();
      for (let i = 0; i < d.length; i += 4 * 97) seen.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4));
      return seen.size; })()`);
    assert.ok(varied > 40, `canvas shows a rendered scene (${varied} colour buckets)`);
    const s = await stats(page);
    assert.ok(s.perLayer['back']! > 0 && s.perLayer['mid']! > 0 && s.perLayer['ground']! > 0);
    for (const p of ['wind.strength', 'wind.direction[0]', 'interaction.radius', 'variation.cardSpread', 'epochLooks.stone_age.plantTint',
      'epochLooks.stone_age.overlay.amount', 'epochLooks.stone_age.rim.emission', 'biomes.forest.back.density', 'biomes.forest.back.cutouts[0]']) {
      assert.equal(await page.count(`[data-path="${p}"]`), 1, `control for ${p}`);
    }
    assert.match(await page.text('#validationCounts'), /valid/);
    assert.equal(await page.text('#sourceChip'), 'master');
    assert.deepEqual(page.errors, []);
  });

  it('animates wind sway and bends foliage near the cursor', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const t0 = await page.eval<number>(`${P}.time`);
    await frames(page, 5);
    assert.ok((await page.eval<number>(`${P}.time`)) > t0, 'wind clock runs');
    await page.eval(`(() => {
      const c = document.getElementById('stage-canvas'); const r = c.getBoundingClientRect();
      for (let i = 0; i < 25; i++) c.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + 150 + i * 24, clientY: r.top + r.height * 0.62, bubbles: true }));
    })()`);
    await frames(page, 8);
    const bent = await page.eval<number>(`Object.values(${P}.dyn).filter((d) => Math.abs(d.bend.pos) > 0.01).length`);
    assert.ok(bent > 0, `cursor bends nearby cutouts (${bent})`);
    assert.ok(Math.abs(await page.eval<number>(`${P}.cam.x`)) > 0.05, 'camera pans with the mouse (parallax)');
    await page.click('#windToggle');
    const paused = await page.eval<number>(`${P}.time`);
    await frames(page, 5);
    assert.equal(await page.eval<number>(`${P}.time`), paused, 'pausing stops the wind clock');
    await page.click('#windToggle');
  });

  it('Wind & Variation controls update the preview live', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await setField(page, 'wind.strength', '0.3');
    assert.equal(await page.eval(`${S}.state.work.wind.strength`), 0.3);
    assert.equal(await page.eval(`${P}.config.wind.strength`), 0.3, 'preview reads the edited config');
    await setField(page, 'variation.flipChance', '1');
    await frames(page);
    assert.ok(await page.eval<boolean>(`${S}.preview.instances().every((i) => i.flipped)`), 'flip chance 1 flips everything');
    await setField(page, 'variation.flipChance', '0');
    await frames(page);
    assert.ok(await page.eval<boolean>(`${S}.preview.instances().every((i) => !i.flipped)`));
  });

  it('Epoch Look controls re-tint the preview', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const v0 = await page.eval<number>(`${P}.lookVersion`);
    await setField(page, 'epochLooks.stone_age.plantTint', '#FF0000');
    await setField(page, 'epochLooks.stone_age.overlay.amount', '0.9');
    await frames(page);
    assert.ok((await page.eval<number>(`${P}.lookVersion`)) > v0, 'textures re-baked');
    assert.equal(await page.eval(`${P}.look.plantTint`), '#FF0000');
    assert.equal(await page.eval(`${P}.look.overlay.amount`), 0.9);
    await page.eval(`(() => { const s = document.getElementById('epochSelect'); s.value = 'sci_fi'; s.dispatchEvent(new Event('change')); })()`);
    await frames(page);
    assert.equal(await page.eval(`${P}.look.overlay.type`), 'circuits');
    assert.equal(await page.count('[data-path="epochLooks.sci_fi.rim.color"]'), 1, 'panel follows the epoch');
  });

  it('Biome Layers: density, weights and add / remove cutouts regenerate the stage', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await setField(page, 'biomes.forest.back.density', '0');
    await frames(page);
    assert.equal((await stats(page)).perLayer['back'], 0);
    await setField(page, 'biomes.forest.back.density', '1');
    await frames(page);
    assert.ok((await stats(page)).perLayer['back']! > 10);

    await page.type('.ct-row-wrap[data-path="biomes.forest.back.cutouts[0]"] .ct-weight input.num', '0');
    await frames(page);
    assert.equal((await stats(page)).perCutout['back:tree_oak_a'] ?? 0, 0, 'weight 0 removes the cutout');

    const before = await page.eval<number>(`${S}.state.work.biomes.forest.back.cutouts.length`);
    await page.eval(`(() => { const s = document.getElementById('addCutoutSelect'); s.value = 'tree_birch_a'; s.dispatchEvent(new Event('change')); })()`);
    await page.click('#addCutoutBtn');
    await page.waitFor(`${S}.state.work.biomes.forest.back.cutouts.length === ${before + 1}`, 'cutout added');
    await frames(page);
    assert.ok(((await stats(page)).perCutout['back:tree_birch_a'] ?? 0) > 0, 'new cutout appears on stage');
    await page.eval(`document.querySelector('.ct-row-wrap[data-cutout="tree_birch_a"] .ct-remove').click()`);
    await page.waitFor(`${S}.state.work.biomes.forest.back.cutouts.length === ${before}`, 'cutout removed');

    await page.click('.band-tab[data-band="front"]');
    await page.click('#bandEditor button', { text: 'Add front band' });
    await page.waitFor(`!!${S}.state.work.biomes.forest.front`, 'front band');
    await page.eval(`(() => { const s = document.getElementById('addCutoutSelect'); s.value = 'bush_fern_a'; s.dispatchEvent(new Event('change')); })()`);
    await page.click('#addCutoutBtn');
    await setField(page, 'biomes.forest.front.density', '1');
    await frames(page);
    assert.ok((await stats(page)).perLayer['front']! > 0, 'front band renders');
    assert.match(await page.text('#validationCounts'), /valid/);
  });

  it('shows validation errors inline, and Save is rejected by PUT /api/foliage until fixed', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('.band-tab[data-band="mid"]');
    await setField(page, 'biomes.forest.mid.density', '1.5');
    await page.waitFor(`document.querySelector('.field[data-path="biomes.forest.mid.density"]').classList.contains('has-error')`, 'inline error');
    assert.match(await page.text('.field[data-path="biomes.forest.mid.density"] .field-msg'), /between 0 and 1/);
    assert.match(await page.text('#saveBtn'), /1 error/);
    await page.eval('window.__noReload = true');
    await page.click('#saveBtn');
    await page.waitFor(`document.getElementById('validationTitle').textContent === 'Save rejected by server'`, 'server rejection');
    assert.equal(fs.existsSync(pgFile()), false, 'nothing saved');
    assert.match(await page.text('#validationList'), /biomes\.forest\.mid\.density/);

    await setField(page, 'biomes.forest.mid.density', '0.5');
    await page.waitFor(`!document.querySelector('.field[data-path="biomes.forest.mid.density"]').classList.contains('has-error')`, 'error cleared');
    await page.click('#saveBtn');
    await page.waitFor(`document.getElementById('dirtyChip').hidden`, 'saved');
    const saved = JSON.parse(fs.readFileSync(pgFile(), 'utf8'));
    assert.equal(saved.biomes.forest.mid.density, 0.5);
    assert.equal(saved.wind.strength, 0.3);
    assert.equal(saved.epochLooks.stone_age.plantTint, '#FF0000');
    assert.ok(saved.biomes.forest.front);
    assert.equal(await page.text('#sourceChip'), 'playground');
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(await page.eval('window.__noReload'), true, 'saving does not hot-reload the editor');
  });

  it('Revert restores the last saved state; reveal jumps to errors in other biomes', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await setField(page, 'wind.speed', '4');
    assert.equal(await page.eval(`document.getElementById('dirtyChip').hidden`), false);
    await page.click('#revertBtn');
    await page.waitFor(`document.getElementById('dirtyChip').hidden`, 'reverted');
    assert.equal(await page.eval(`${S}.state.work.wind.speed`), 1.7);

    await page.eval(`${S}.state.work.biomes.desert.ground.density = 7`);
    await setField(page, 'wind.speed', '1.8');
    await page.click('#validationList li', { text: 'biomes.desert.ground.density' });
    await page.waitFor(`document.getElementById('biomeSelect').value === 'desert'`, 'switched biome');
    assert.equal(await page.eval(`${S}.state.ui.band`), 'ground');
    assert.ok(await page.eval<boolean>(`document.querySelector('.field[data-path="biomes.desert.ground.density"]').classList.contains('has-error')`));
    await page.click('#revertBtn');
    await page.waitFor(`document.getElementById('dirtyChip').hidden`, 'reverted again');
  });

  it('Cardboard bend controls show engine defaults and drive the card springs', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    for (const k of ['hinge', 'stiffness', 'damping', 'windResponse', 'cursorResponse', 'maxBend']) {
      assert.equal(await page.count(`.field.is-default[data-path="bend.${k}"]`), 1, `bend.${k} shows its default`);
    }
    await setField(page, 'bend.hinge', '0.1');
    await setField(page, 'bend.stiffness', '420');
    assert.deepEqual(await page.eval(`${S}.state.work.bend`), { hinge: 0.1, stiffness: 420 });
    assert.equal(await page.count('.field.is-default[data-path="bend.hinge"]'), 0);
    const resolved = await page.eval<{ hinge: number; stiffness: number; damping: number }>(`window.StageEngine.resolveBend(${P}.config)`);
    assert.equal(resolved.hinge, 0.1);
    assert.equal(resolved.stiffness, 420);
    assert.equal(resolved.damping, 0.75);
    await page.click('#windFields .group-title button', { text: 'Use defaults' });
    await page.waitFor(`${S}.state.work.bend === undefined`, 'bend removed');
    assert.equal(await page.count('.field.is-default[data-path="bend.hinge"]'), 1);
  });

  it('forest grows cute flowers and tall grass blocks', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.eval(`(() => { const s = document.getElementById('biomeSelect'); s.value = 'forest'; s.dispatchEvent(new Event('change')); })()`);
    await frames(page, 4);
    const s = await stats(page);
    const flowers = Object.keys(s.perCutout).filter((k) => k.includes(':flower_'));
    assert.ok(flowers.length >= 2, `flowers on stage (${flowers.join(', ')})`);
    assert.ok(Object.keys(s.perCutout).some((k) => k.endsWith(':grass_tallblock_a')), 'tall grass blocks on stage');
    assert.ok(await page.eval<boolean>(`${S}.preview.instances().some((i) => i.form === 'stacked' && i.cardOffsets.length >= 3)`));
  });

  it('Stage Set: ground texture and set pieces (add, place by drag, validate, remove)', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.eval(`(() => { const s = document.getElementById('biomeSelect'); s.value = 'forest'; s.dispatchEvent(new Event('change')); })()`);
    await page.eval(`(() => { const s = document.querySelector('.field[data-path="biomes.forest.floor.texture"] select'); s.value = 'boards'; s.dispatchEvent(new Event('change')); })()`);
    assert.equal(await page.eval(`${S}.state.work.biomes.forest.floor.texture`), 'boards');
    await frames(page);
    assert.match(await page.eval<string>(`${P}.floorKey`), /"texture":"boards"/);

    await page.click('button[data-add="cliff+stairs"]');
    await page.waitFor(`(${S}.state.work.biomes.forest.setPieces || []).length === 1`, 'cliff added');
    const cliff = await page.eval<{ id: string; type: string; stairs: string }>(`${S}.state.work.biomes.forest.setPieces[0]`);
    assert.equal(cliff.type, 'cliff');
    assert.equal(cliff.stairs, 'right');
    assert.equal(await page.count(`.piece-row.open[data-piece="${cliff.id}"]`), 1);
    await setField(page, 'biomes.forest.setPieces[0].width', '8');
    await setField(page, 'biomes.forest.setPieces[0].z', '3');
    await frames(page, 6);
    assert.ok(await page.eval<boolean>(`${P}.drawables.some((d) => d.kind === 'set' && d.piece.id === '${cliff.id}')`), 'cliff drawn');
    assert.ok((await page.eval<number>(`${S}.preview.stats().onPieces`)) > 0, 'foliage stands on the cliff top');

    // drag the cliff across the floor
    const x0 = await page.eval<number>(`${S}.state.work.biomes.forest.setPieces[0].x`);
    await page.eval(`(() => {
      const S = ${P}; const c = document.getElementById('stage-canvas'); const r = c.getBoundingClientRect();
      const d = S.drawables.find((x) => x.kind === 'set' && x.part.id === '${cliff.id}');
      const cx = r.left + (d.bbox[0] + d.bbox[2]) / 2 / S.dpr, cy = r.top + (d.bbox[1] * 0.3 + d.bbox[3] * 0.7) / S.dpr;
      c.dispatchEvent(new MouseEvent('mousemove', { clientX: cx, clientY: cy, bubbles: true }));
      c.dispatchEvent(new MouseEvent('mousedown', { clientX: cx, clientY: cy, button: 0, bubbles: true }));
      c.dispatchEvent(new MouseEvent('mousemove', { clientX: cx + 120, clientY: cy, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`);
    const x1 = await page.eval<number>(`${S}.state.work.biomes.forest.setPieces[0].x`);
    assert.ok(x1 > x0 + 0.5, `dragged right (${x0} → ${x1})`);
    assert.equal(Number(await page.eval(`document.querySelector('.field[data-path="biomes.forest.setPieces[0].x"] input.num').value`)), x1, 'slider follows the drag');

    await setField(page, 'biomes.forest.setPieces[0].height', '0');
    await page.waitFor(`document.querySelector('.field[data-path="biomes.forest.setPieces[0].height"]').classList.contains('has-error')`, 'inline set piece error');
    assert.match(await page.text('#validationList'), /setPieces\[0\]\.height/);
    assert.ok(await page.eval<boolean>(`document.getElementById('stagePanel').classList.contains('has-error')`));
    await setField(page, 'biomes.forest.setPieces[0].height', '1.2');

    await page.click('button[data-add="castle"]');
    await page.waitFor(`${S}.state.work.biomes.forest.setPieces.length === 2`, 'castle added');
    await frames(page, 4);
    assert.ok(await page.eval<boolean>(`${P}.drawables.filter((d) => d.kind === 'set' && d.piece.type === 'castle').length >= 8`), 'castle parts drawn');
    await page.eval(`document.querySelector('.piece-row[data-piece="castle_1"] .ct-remove').click()`);
    await page.waitFor(`${S}.state.work.biomes.forest.setPieces.length === 1`, 'castle removed');
    assert.match(await page.text('#validationCounts'), /valid/);
    await page.click('#revertBtn');
    await page.waitFor(`document.getElementById('dirtyChip').hidden`, 'reverted');
    assert.deepEqual(page.errors, []);
  });

  it('lets any enemy slot stand a different enemy (e.g. replace the siren)', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.eval(`(() => { const s = document.getElementById('enemyCount'); s.value = '2'; s.dispatchEvent(new Event('change')); })()`);
    await page.waitFor(`document.querySelectorAll('.enemy-pick').length === 2`, 'two enemy pickers');
    assert.equal(await page.eval(`document.querySelector('.enemy-pick[data-slot="0"]').value`), 'cast:siren', 'arena default');
    await page.eval(`(() => { const s = document.querySelector('.enemy-pick[data-slot="0"]'); s.value = 'rig:bear'; s.dispatchEvent(new Event('change')); })()`);
    await page.waitFor(`${P}.drawables.some((d) => d.kind === 'prop' && d.prop.uid === 'cast-enemy1' && d.prop.defId === 'rig:bear')`, 'bear replaces the siren');
    assert.ok(!(await page.eval<boolean>(`${P}.drawables.some((d) => d.kind === 'prop' && d.prop.defId === 'cast:siren')`)), 'no siren left');
    assert.deepEqual(JSON.parse(await page.eval<string>(`localStorage.getItem('stageStudio.ui')`)).enemyCast, ['rig:bear'], 'choice is remembered');
    await page.eval(`(() => { const s = document.getElementById('enemyCount'); s.value = '1'; s.dispatchEvent(new Event('change')); })()`);
  });

  it('places a sprite from the puppet library on the stage floor', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.waitFor(`!!document.querySelector('#propSelect option[value="rig:bear"]')`, 'sprite catalog');
    await page.eval(`(() => { const s = document.getElementById('propSelect'); s.value = 'rig:bear'; })()`);
    await page.click('#placeBtn');
    await page.eval(`(() => {
      const c = document.getElementById('stage-canvas'); const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + r.width * 0.45, clientY: r.top + r.height * 0.8, bubbles: true }));
      c.dispatchEvent(new MouseEvent('mousedown', { clientX: r.left + r.width * 0.45, clientY: r.top + r.height * 0.8, button: 0, bubbles: true }));
    })()`);
    await page.waitFor(`${S}.state.ui.props.length === 1`, 'prop placed');
    const prop = await page.eval<{ defId: string; z: number }>(`${S}.state.ui.props[0]`);
    assert.equal(prop.defId, 'rig:bear');
    assert.ok(prop.z < 0, 'placed in front of the action lane');
    await page.waitFor(`${P}.drawables.some((d) => d.kind === 'prop' && d.prop.defId === 'rig:bear')`, 'bear drawn');
    assert.ok(await page.eval<boolean>(`${P}.drawables.some((d) => d.kind === 'prop' && d.prop.cast)`), 'arena cast stands in the action zones');
    await page.click('#propsBar .ct-remove');
    await page.waitFor(`${S}.state.ui.props.length === 0`, 'prop removed');
    assert.deepEqual(page.errors, []);
  });
});
