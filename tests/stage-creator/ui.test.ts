import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { createStageCreatorServer } from '../../packages/stage-creator/src/server.ts';
import { Browser, findChrome, type Page } from '../helpers/cdp.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * End-to-end UI tests: headless Chrome drives the Stage Creator against a temporary copy of data/,
 * with real mouse events on both canvases. Skipped (not failed) when no Chrome / Chromium is installed;
 * set CHROME_PATH to one.
 */

interface Env {
  root: string;
  base: string;
  browser: Browser;
  page: Page;
  server: http.Server;
}
let env: Env | null = null;
const SKIP = 'No Chrome / Chromium found (set CHROME_PATH to run the UI tests).';
const APP = 'window.StageCreatorApp';
const stageFile = (id: string) => path.join(env!.root, 'data', 'master', 'BaseCampaign', 'stages', `${id}.json`);

function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip(SKIP);
  return false;
}

const frames = (page: Page, n = 3) =>
  page.eval(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
const stage = (page: Page) => page.eval<any>(`${APP}.state.stage`);

async function mouse(page: Page, type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', p: { x: number; y: number }, modifiers = 0) {
  await page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers });
}
async function point(page: Page, view: 'map' | 'brick', x: number, y: number) {
  await frames(page);
  const p = await page.eval<{ x: number; y: number } | null>(`${APP}.views.${view}.cellPoint(${x}, ${y})`);
  assert.ok(p, `no ${view} point for ${x},${y}`);
  return p!;
}
async function drag(page: Page, view: 'map' | 'brick', from: [number, number], to: [number, number], modifiers = 0) {
  const a = await point(page, view, from[0], from[1]);
  const b = await point(page, view, to[0], to[1]);
  await mouse(page, 'mouseMoved', a);
  await mouse(page, 'mousePressed', a, modifiers);
  for (let i = 1; i <= 4; i++) await mouse(page, 'mouseMoved', { x: a.x + ((b.x - a.x) * i) / 4, y: a.y + ((b.y - a.y) * i) / 4 }, modifiers);
  await mouse(page, 'mouseReleased', b, modifiers);
  await frames(page);
}
async function click(page: Page, view: 'map' | 'brick', x: number, y: number, modifiers = 0) {
  await drag(page, view, [x, y], [x, y], modifiers);
}
async function ctrlKey(page: Page, key: string) {
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, ctrlKey: true, bubbles: true, cancelable: true }))`);
}
/** Non-background pixels drawn on a canvas (proves something was rendered). */
const inked = (page: Page, id: string) =>
  page.eval<number>(`(() => { const c = document.getElementById('${id}'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const seen = new Set(); for (let i = 0; i < d.length; i += 4 * 97) seen.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return seen.size; })()`);

describe('Stage Creator UI (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-creator-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    // start from a known library: just the worked example (and no prefabs)
    const sd = path.join(root, 'data', 'master', 'BaseCampaign', 'stages');
    for (const f of fs.readdirSync(sd)) if (f !== 'riverside_shrine.json') fs.rmSync(path.join(sd, f));
    fs.rmSync(path.join(root, 'data', 'master', 'BaseCampaign', 'stage-prefabs.json'), { force: true });
    const server = createStageCreatorServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const browser = await Browser.launch(exe, { width: 1600, height: 950 });
    const page = await browser.newPage({ width: 1600, height: 950 });
    env = { root, base: `http://127.0.0.1:${addr.port}/`, browser, page, server };
    await page.goto(env.base + '#riverside_shrine');
    await page.eval('localStorage.clear()');
    await page.waitFor(`${APP} && ${APP}.state.stage && ${APP}.state.stage.id === 'riverside_shrine'`, 'example stage loaded');
    await frames(page, 4);
  });
  after(async () => {
    if (!env) return;
    await env.browser.close();
    await new Promise<void>((resolve) => env!.server.close(() => resolve()));
    fs.rmSync(env.root, { recursive: true, force: true });
  });

  it('opens the example stage with both views drawn and no page errors', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    assert.match(await page.text('#statusLine'), /Opened riverside_shrine — valid/);
    assert.ok((await inked(page, 'mapCanvas')) > 8, 'map drawn');
    assert.ok((await inked(page, 'brickCanvas')) > 8, 'bricks drawn');
    assert.equal(await page.count('#libList li'), 1);
    assert.deepEqual(page.errors, []);
  });

  it('paints terrain with a brush stroke on the map, with undo / redo', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('1');
    await page.click('#palette .swatch', { text: 'Sand' });
    await drag(page, 'map', [1, 9], [4, 9]);
    let s = await stage(page);
    const sandChar = Object.keys(s.legend.base).find((k) => s.legend.base[k] === 'sand');
    assert.equal(s.layers.base[9].slice(1, 5), sandChar!.repeat(4));
    assert.equal(await page.eval(`${APP}.isDirty()`), true);
    await page.eval(`${APP}.undo()`);
    s = await stage(page);
    assert.equal(s.layers.base[9].slice(1, 5), 'gggg');
    await page.eval(`${APP}.redo()`);
    assert.equal((await stage(page)).layers.base[9].slice(1, 5), sandChar!.repeat(4));
  });

  it('raises bricks by clicking the brick view, and lowers with Shift', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('3');
    await page.key('B');
    await click(page, 'brick', 3, 10);
    assert.equal((await stage(page)).layers.height[10][3], 1);
    await click(page, 'brick', 3, 10);
    assert.equal((await stage(page)).layers.height[10][3], 2, 'the raised column is picked again');
    await click(page, 'brick', 3, 10, 8 /* Shift */);
    assert.equal((await stage(page)).layers.height[10][3], 1);
  });

  it('places a special object and registers its key in the catalogue', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('4');
    await page.click('#palette button', { text: 'Special key' });
    await page.type('#dialogBody input.text', 'Whispering Well');
    await page.click('#dialogOk');
    await page.waitFor(`${APP}.state.pal.objectType === 'special:whispering_well'`, 'special registered');
    const defs = JSON.parse(fs.readFileSync(path.join(env!.root, 'data', 'master', 'BaseCampaign', 'stage-definitions.json'), 'utf8'));
    assert.ok(defs.specialObjects.some((s: any) => s.key === 'whispering_well'));
    await click(page, 'map', 2, 4);
    const s = await stage(page);
    const o = s.objects.find((x: any) => x.key === 'whispering_well');
    assert.ok(o, 'placed');
    assert.equal(o.type, 'special');
    assert.equal(o.locked, true, 'special objects start locked');
    assert.match(await page.text('#selTitle'), /Special object · Whispering Well/);
  });

  it('draws a ladder connector with live rule checks', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('7');
    await page.click('#palette .swatch', { text: 'Ladder' });
    await drag(page, 'map', [4, 4], [4, 3]);
    const s = await stage(page);
    const c = s.connectors[s.connectors.length - 1];
    assert.equal(c.type, 'ladder');
    assert.deepEqual([c.from, c.to], [{ x: 4, y: 4 }, { x: 4, y: 3 }]);
    assert.match(await page.text('#selBody'), /Valid ladder/);
  });

  it('adds a hot spot, an edge entrance and keeps validation live', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('5');
    await page.click('#palette .swatch', { text: 'Event trigger' });
    await drag(page, 'map', [8, 9], [9, 10]);
    let s = await stage(page);
    assert.deepEqual(s.hotspots[s.hotspots.length - 1].rects, [{ x: 8, y: 9, w: 2, h: 2 }]);
    assert.match(await page.text('#valList'), /needs "eventId"/);
    await page.key('6');
    await drag(page, 'map', [4, -1], [6, -1]);
    s = await stage(page);
    const e = s.entrances[s.entrances.length - 1];
    assert.deepEqual([e.side, e.start, e.width], ['north', 4, 3]);
  });

  it('refuses production while invalid, then saves once fixed', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#statusSeg button', { text: 'Production ready' });
    assert.equal((await stage(page)).status, 'draft');
    assert.match(await page.text('#statusLine'), /Fix 1 error/);
    // fix the event trigger by choosing an event in the inspector
    await page.eval(`(() => { const s = [...document.querySelectorAll('#selBody select')].find((x) => [...x.options].some((o) => o.value === 'event_echoing_grove'));
      s.value = 'event_echoing_grove'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    assert.equal(await page.eval(`${APP}.state.validation.valid`), true);
    await page.click('#statusSeg button', { text: 'Production ready' });
    assert.equal((await stage(page)).status, 'production');
    await page.click('#saveBtn');
    await page.waitFor(`/Saved riverside_shrine/.test(document.getElementById('statusLine').textContent)`, 'saved');
    const onDisk = JSON.parse(fs.readFileSync(stageFile('riverside_shrine'), 'utf8'));
    assert.equal(onDisk.status, 'production');
    assert.ok(onDisk.objects.some((o: any) => o.key === 'whispering_well'));
    assert.equal(await page.eval(`${APP}.isDirty()`), false);
  });

  it('animates the brick view rotation (and the map camera follows)', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    assert.equal(await page.eval(`${APP}.views.brick.angle()`), 0);
    await page.click('#rotR');
    const mid = await page.waitFor<number>(`(() => { const a = ${APP}.views.brick.angle(); return a > 0.05 && a < 0.95 ? a : 0; })()`, 'a mid-turn angle', 3000);
    assert.ok(mid > 0 && mid < 1, `mid angle ${mid}`);
    await page.waitFor(`!${APP}.views.brick.animating()`, 'rotation finished', 3000);
    assert.equal(await page.eval(`${APP}.views.brick.angle()`), 1);
    assert.equal(await page.eval(`${APP}.views.brick.rotation()`), 1);
    await frames(page);
    assert.equal(await page.eval(`${APP}.state.overlay.camera`), 1);
    // picking still lands on the right cell after turning (the camera now looks from the north-east,
    // so use a cell on that side that nothing can stand in front of)
    await page.key('3');
    const before = (await stage(page)).layers.height[5][15];
    await click(page, 'brick', 15, 5);
    assert.equal((await stage(page)).layers.height[5][15], before + 1);
    await page.eval(`${APP}.undo()`);
    await page.click('#rotL');
    await page.waitFor(`!${APP}.views.brick.animating() && ${APP}.views.brick.angle() === 0`, 'rotated back', 3000);
  });

  it('previews a seeded variant read-only and leaves it on the next edit', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const authored = JSON.stringify(await stage(page));
    await page.eval(`${APP}.rollVariant('ui_seed_1')`);
    assert.equal(await page.eval(`!document.getElementById('variantBanner').hidden`), true);
    assert.match(await page.text('#variantText'), /seed “ui_seed_1”/);
    assert.equal(JSON.stringify(await stage(page)), authored, 'the authored stage is untouched');
    assert.match(await page.text('#variationBody'), /change\(s\)|No changes/);
    await click(page, 'map', 0, 11);
    assert.equal(await page.eval(`${APP}.state.variant`), null);
    assert.equal(JSON.stringify(await stage(page)), authored, 'the click only left the preview');
    assert.equal(await page.eval(`document.getElementById('variantBanner').hidden`), true);
  });

  it('adds a terrain type in the catalogue editor and paints with it', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('1');
    await page.click('#catalogueBtn');
    await page.waitFor(`!!document.querySelector('#catBody tbody tr')`, 'catalogue open');
    await page.click('#catBody button', { text: '+ Terrain' });
    await page.eval(`(() => { const inputs = document.querySelectorAll('#catBody tbody tr:last-child input.text');
      inputs[0].value = 'moss'; inputs[0].dispatchEvent(new Event('input')); inputs[1].value = 'Moss'; inputs[1].dispatchEvent(new Event('input')); })()`);
    await page.click('#catSave');
    await page.waitFor(`/Catalogue saved/.test(document.getElementById('statusLine').textContent)`, 'catalogue saved');
    const defs = JSON.parse(fs.readFileSync(path.join(env!.root, 'data', 'master', 'BaseCampaign', 'stage-definitions.json'), 'utf8'));
    assert.ok(defs.terrain.some((x: any) => x.id === 'moss'));
    await page.click('#palette .swatch', { text: 'Moss' });
    await click(page, 'map', 0, 11);
    assert.equal(await page.eval(`window.StageModel.cellTerrain(${APP}.state.stage, 0, 11)`), 'moss');
  });

  it('arrow tool: shows everything at a spot and drags the top item', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('v');
    assert.equal(await page.eval(`${APP}.state.mode`), 'select');
    await click(page, 'map', 13, 1);
    await page.waitFor(`!document.getElementById('stackPop').hidden`, 'stack popover');
    const rows = await page.eval<string[]>(`[...document.querySelectorAll('#stackPop li .lbl')].map((e) => e.textContent)`);
    assert.deepEqual(rows, ['Stone', 'Hand-placed foliage only', 'Shrine terrace', '★ Elder Talking Tree'], 'ground first, the whole-stage zone under the small one, the tree on top');
    assert.match(await page.text('#stackPop li', 'Elder Talking Tree'), /top/);
    assert.equal(await page.eval(`${APP}.state.sel.id`), 'elder_tree', 'the top item is selected');
    // drag the ferry house two cells west
    const before = (await stage(page)).objects.find((o: any) => o.id === 'ferry_house');
    await drag(page, 'map', [11, 9], [9, 9]);
    const after = (await stage(page)).objects.find((o: any) => o.id === 'ferry_house');
    assert.deepEqual([after.x, after.y], [before.x - 2, before.y]);
    // pick the hot spot under the tree from the list, then nudge it with the keyboard
    await click(page, 'map', 13, 1);
    await page.click('#stackPop li', { text: 'Shrine terrace' });
    assert.equal(await page.eval(`${APP}.state.sel.kind`), 'hotspot');
    const y0 = (await stage(page)).hotspots[0].rects[0].y;
    await page.key('ArrowDown');
    assert.equal((await stage(page)).hotspots[0].rects[0].y, y0 + 1);
    await page.eval(`${APP}.undo()`);
    // overlay items can be grabbed and moved too
    await drag(page, 'map', [1, 4], [1, 5]);
    assert.equal(await page.eval(`window.StageModel.cellOverlay(${APP}.state.stage, 1, 5)`), 'tree');
  });

  it('resizes a zone with its handles and covers the whole stage in one click', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('v');
    await click(page, 'map', 1, 10); // South bank zone (0,8 5×4) — nothing else there
    await page.key('Escape');
    assert.equal(await page.eval(`${APP}.state.sel.id`), 'south_bank_pack');
    await frames(page);
    const e = await page.eval<{ x: number; y: number }>(`${APP}.views.map.handlePoint('e')`);
    assert.ok(e, 'east handle drawn');
    const target = await point(page, 'map', 8, 10);
    const cell = await page.eval<number>(`${APP}.views.map.geometry().cell`);
    await mouse(page, 'mouseMoved', e);
    assert.equal(await page.eval(`document.getElementById('mapCanvas').style.cursor`), 'ew-resize');
    await mouse(page, 'mousePressed', e);
    await mouse(page, 'mouseMoved', { x: (e.x + target.x) / 2, y: e.y });
    await mouse(page, 'mouseMoved', { x: target.x + cell / 2, y: e.y });
    await mouse(page, 'mouseReleased', { x: target.x + cell / 2, y: e.y });
    await frames(page);
    assert.deepEqual((await stage(page)).hotspots[1].rects, [{ x: 0, y: 8, w: 9, h: 4 }]);
    await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true }))`);
    assert.deepEqual((await stage(page)).hotspots[1].rects, [{ x: 0, y: 8, w: 9, h: 3 }]);
    await page.click('#selBody button', { text: 'Cover whole stage' });
    assert.deepEqual((await stage(page)).hotspots[1].rects, [{ x: 0, y: 0, w: 16, h: 12 }]);
    assert.match(await page.text('#selBody'), /covers the whole stage/);
    await page.eval(`${APP}.undo()`);
    await page.eval(`${APP}.undo()`);
    await page.eval(`${APP}.undo()`);
    assert.deepEqual((await stage(page)).hotspots[1].rects, [{ x: 0, y: 8, w: 5, h: 4 }]);
  });

  it('gives objects conditions and triggers, and entrances a role', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('v');
    await click(page, 'map', 9, 9); // the ferry house
    await page.key('Escape');
    assert.equal(await page.eval(`${APP}.state.sel.id`), 'ferry_house');
    const setRow = (label: string, value: string) => page.eval(`(() => {
      const row = [...document.querySelectorAll('#selBody .cond-box .row')].find((r) => r.querySelector('label').textContent === ${JSON.stringify(label)});
      const i = row.querySelector('input, select'); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await setRow('Flags set', 'ferry:running, river:calm');
    await setRow('Sets flags', 'ferry:ticket_bought');
    await setRow('Note for game', 'Ferry ticket counter');
    const house = (await stage(page)).objects.find((o: any) => o.id === 'ferry_house');
    assert.deepEqual(house.when, { flags: ['ferry:running', 'river:calm'] });
    assert.deepEqual(house.trigger, { setsFlags: ['ferry:ticket_bought'], note: 'Ferry ticket counter' });
    assert.match(await page.text('#valList'), /"ferry:running" is used in a condition but not set/);
    await setRow('Flags set', '');
    assert.equal((await stage(page)).objects.find((o: any) => o.id === 'ferry_house').when, undefined, 'clearing the flags removes the condition');
    // entrance role
    await page.eval(`${APP}.select('entrance', 'east_trail')`);
    await page.eval(`(() => { const s = [...document.querySelectorAll('#selBody .row')].find((r) => r.querySelector('label') && r.querySelector('label').textContent === 'Role').querySelector('select');
      s.value = 'exit'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    assert.equal((await stage(page)).entrances.find((e: any) => e.id === 'east_trail').role, 'exit');
    assert.equal(await page.eval(`${APP}.state.validation.valid`), true, 'the other entrances (in and out) lead to the exit');
  });

  it('height mode: an obvious raise / lower toggle and a badge at the pointer', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('3');
    await page.key('B');
    await page.click('#palette .height-ops button', { text: 'Lower' });
    assert.equal(await page.eval(`${APP}.state.pal.heightOp`), 'lower');
    const p = await point(page, 'brick', 0, 10);
    await mouse(page, 'mouseMoved', p);
    assert.equal(await page.eval(`document.getElementById('cursorBadge').hidden`), false);
    assert.equal(await page.text('#cursorBadge'), '▼ −1');
    const before = (await stage(page)).layers.height[10][0];
    await click(page, 'brick', 0, 10);
    assert.equal((await stage(page)).layers.height[10][0], Math.max(0, before - 1));
    await page.key('+');
    assert.equal(await page.eval(`${APP}.state.pal.heightOp`), 'raise');
    await mouse(page, 'mouseMoved', { x: p.x + 2, y: p.y });
    assert.equal(await page.text('#cursorBadge'), '▲ +1');
    await click(page, 'brick', 0, 10);
    await page.eval(`${APP}.undo()`);
    await page.eval(`${APP}.undo()`);
    assert.equal((await stage(page)).layers.height[10][0], before);
    await page.key('1');
    assert.equal(await page.eval(`document.getElementById('cursorBadge').hidden`), true, 'only in Height mode');
    assert.ok(await page.count('#palette .height-jump') === 1, 'Terrain mode offers a jump to raise / lower');
  });

  it('marks foliage zones with an amount and previews random foliage', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('5');
    await page.click('#palette .swatch', { text: 'Foliage' });
    await page.click('#palette .seg-btn', { text: 'large' });
    await drag(page, 'map', [0, 9], [4, 11]);
    const s = await stage(page);
    const z = s.hotspots[s.hotspots.length - 1];
    assert.equal(z.type, 'foliage');
    assert.deepEqual(z.params, { density: 'large', mix: 'any' });
    await page.click('#showSeg button', { text: 'Foliage' });
    await page.waitFor(`${APP}.state.foliagePrev && ${APP}.state.foliagePrev.count > 0`, 'foliage preview');
    assert.match(await page.text('#statusLine'), /Foliage preview: \d+ random item/);
    const cells = await page.eval<string[]>(`Object.keys(${APP}.state.foliagePrev.map)`);
    assert.ok(cells.every((k) => { const i = Number(k); return i % 16 <= 4 && Math.floor(i / 16) >= 9; }), 'only inside the new zone (the rest of the stage is "none")');
    await page.click('#showSeg button', { text: 'Foliage' });
    assert.equal(await page.eval(`${APP}.state.foliagePrev`), null);
    await page.eval(`${APP}.undo()`);
  });

  it('shows planned foliage as small symbols in foliage zones (denser zones, more symbols)', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    assert.deepEqual(await page.eval(`${APP}.state.foliageMarks`), {}, 'the example is all "none"');
    await page.key('5');
    await page.click('#palette .swatch', { text: 'Foliage' });
    await page.click('#palette .seg-btn', { text: 'small' });
    await drag(page, 'map', [0, 8], [7, 11]);
    const small = Object.keys(await page.eval<any>(`${APP}.state.foliageMarks`)).length;
    await page.eval(`${APP}.undo()`);
    await page.click('#palette .seg-btn', { text: 'large' });
    await drag(page, 'map', [0, 8], [7, 11]);
    const large = Object.keys(await page.eval<any>(`${APP}.state.foliageMarks`)).length;
    assert.ok(large > small, `large ${large} > small ${small}`);
    assert.ok((await inked(page, 'mapCanvas')) > 8);
    await page.eval(`${APP}.undo()`);
  });

  it('entrances are required or optional', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.eval(`${APP}.select('entrance', 'west_trail')`);
    assert.match(await page.text('#selBody'), /Optional: the world builder may remove it/);
    await page.click('#selBody .seg-btn', { text: 'Required' });
    assert.equal((await stage(page)).entrances.find((e: any) => e.id === 'west_trail').required, true);
    assert.match(await page.text('#selBody'), /Required: always part of the stage/);
    await page.eval(`${APP}.undo()`);
  });

  it('lists NPC places with their odds', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const setParam = (name: string, value: string | boolean) => page.eval(`(() => {
      const i = [...document.querySelectorAll('#selBody .row')].find((r) => r.querySelector('label') && r.querySelector('label').textContent === ${JSON.stringify(name)}).querySelector('input');
      if (typeof ${JSON.stringify(value)} === 'boolean') i.checked = ${JSON.stringify(value)}; else i.value = ${JSON.stringify(value)};
      i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.key('5');
    await page.click('#palette .swatch', { text: 'NPC place' });
    await drag(page, 'map', [6, 10], [7, 10]);
    await setParam('group', 'merchant');
    await setParam('weight', '3');
    await setParam('required', true);
    await drag(page, 'map', [9, 10], [10, 10]);
    await setParam('group', 'merchant');
    const plan = await page.eval<any[]>(`window.StageModel.npcPlan(${APP}.state.stage)`);
    const merchant = plan.find((p) => p.id === 'merchant');
    assert.equal(merchant.required, true);
    assert.deepEqual(merchant.places.map((q: any) => q.share), [75, 25]);
    assert.equal(await page.eval(`!document.getElementById('npcPanel').hidden`), true);
    assert.match(await page.text('#npcBody'), /merchant — any NPC/);
    assert.match(await page.text('#npcBody'), /required · one of 2 places: .* 75% · .* 25%/);
  });

  it('can be mirrored (left ↔ right) with a preview', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    assert.equal((await stage(page)).canBeMirrored, true);
    await page.click('#stageBody button', { text: 'Preview' });
    assert.match(await page.text('#variantText'), /Mirrored preview \(left ↔ right\)/);
    const shown = await page.eval<any>(`${APP}.state.variant.result.stage.objects.find((o) => o.id === 'elder_tree')`);
    assert.equal(shown.x, 16 - 12 - 3);
    await page.key('Escape');
    await page.eval(`(() => { const c = [...document.querySelectorAll('#stageBody label.check')].find((l) => /Can be mirrored/.test(l.textContent)).querySelector('input'); c.click(); })()`);
    assert.equal((await stage(page)).canBeMirrored, false);
    assert.equal(await page.count('#stageBody button.ghost.small'), await page.eval(`[...document.querySelectorAll('#stageBody button.ghost.small')].filter((b) => b.textContent !== 'Preview').length`), 'no preview when it cannot be mirrored');
    await page.eval(`${APP}.undo()`);
  });

  it('copies a region into another stage (rotated) and stamps a saved prefab', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('m');
    await drag(page, 'map', [8, 7], [12, 11]); // the house was moved 2 cells west above
    assert.deepEqual(await page.eval(`${APP}.state.region`), { x: 8, y: 7, w: 5, h: 5 });
    await ctrlKey(page, 'c');
    assert.match(await page.text('#statusLine'), /Copied 5×5 \(1 objects/);
    await page.click('#palette button', { text: 'Save as prefab' });
    await page.type('#dialogBody input.text', 'Ferry landing');
    await page.click('#dialogOk');
    await page.waitFor(`/Saved prefab/.test(document.getElementById('statusLine').textContent)`, 'prefab saved');
    const prefabs = JSON.parse(fs.readFileSync(path.join(env!.root, 'data', 'master', 'BaseCampaign', 'stage-prefabs.json'), 'utf8')).prefabs;
    assert.deepEqual(prefabs.map((p: any) => p.id), ['ferry_landing']);
    // into a brand-new stage
    await page.eval(`${APP}.save()`);
    await page.waitFor(`!${APP}.isDirty()`, 'saved before switching');
    await page.click('#newBtn');
    await page.type('#dialogBody input.text', 'Paste Target');
    await page.click('#dialogOk');
    await page.waitFor(`${APP}.state.stage && ${APP}.state.stage.id === 'paste_target'`, 'new stage');
    await ctrlKey(page, 'v');
    await page.key('r');
    await click(page, 'map', 6, 6);
    let s = await stage(page);
    assert.equal(s.objects.length, 1);
    assert.equal(s.objects[0].facing, 'north', 'rotated once: west → north');
    assert.equal(await page.eval(`${APP}.state.paste`), null, 'a plain click places once');
    await page.click('#prefabBody button', { text: 'Stamp' });
    await click(page, 'map', 16, 10);
    s = await stage(page);
    assert.deepEqual(s.objects.map((o: any) => o.id), ['ferry_house_1', 'ferry_house_2']);
    await page.eval(`${APP}.save()`);
    await page.waitFor(`!${APP}.isDirty()`, 'saved');
  });

  it('creates a monument stage from the New dialog', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#newBtn');
    await page.click('#dialogBody .seg-btn', { text: 'From monument' });
    await page.eval(`(() => { const s = [...document.querySelectorAll('#dialogBody .fields')][1].querySelector('select'); s.value = 'windgap_crossing'; })()`);
    await page.click('#dialogOk');
    await page.waitFor(`${APP}.state.stage && ${APP}.state.stage.id === 'windgap_crossing'`, 'monument stage opened');
    const s = await stage(page);
    assert.equal(s.isMonument, true);
    assert.equal(s.monumentId, 'windgap_crossing');
    assert.ok(fs.existsSync(stageFile('windgap_crossing')));
    assert.equal(await page.count('#libList li'), 3, 'riverside_shrine, paste_target, windgap_crossing');
    assert.equal(await page.eval(`!document.getElementById('monumentChip').hidden`), true);
    assert.deepEqual(page.errors, []);
  });

  it('publishes the monument to monuments.json when saved as production ready', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const monFile = path.join(env!.root, 'data', 'master', 'BaseCampaign', 'monuments.json');
    await page.waitFor(`!document.getElementById('monumentPanel').hidden`, 'monument panel');
    await page.eval(`(() => { const i = [...document.querySelectorAll('#monumentBody .row')].find((r) => r.querySelector('label') && r.querySelector('label').textContent === 'Subtitle').querySelector('input');
      i.value = 'The Singing Gap'; i.dispatchEvent(new Event('change')); })()`);
    assert.match(await page.text('#monumentBody .note'), /updates monuments.json: .*subtitle/);
    await page.click('#statusSeg button', { text: 'Production ready' });
    await page.click('#saveBtn');
    await page.waitFor(`/published monument "windgap_crossing"/.test(document.getElementById('statusLine').textContent)`, 'published');
    const rec = JSON.parse(fs.readFileSync(monFile, 'utf8')).monuments.find((m: any) => m.id === 'windgap_crossing');
    assert.equal(rec.subtitle, 'The Singing Gap');
    const diff = await page.eval<string[]>(`(() => { const A = ${APP}.state; const pub = A.refs.monuments.find((m) => m.id === 'windgap_crossing');
      return window.StageModel.monumentDiff(window.StageModel.monumentRecord(A.stage, A.defs), pub); })()`);
    assert.deepEqual(diff, []);
    assert.match(await page.text('#monumentChip'), /✓/);
  });

  it('imports the monuments that have no stage yet from the library', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const records = JSON.parse(fs.readFileSync(path.join(env!.root, 'data', 'master', 'BaseCampaign', 'monuments.json'), 'utf8')).monuments.length;
    await page.click('#libFilter button', { text: '★' });
    assert.equal(await page.count('#libList li.lib-missing'), records - 1, 'every record except the windgap stage made above');
    await page.click('#libList li.lib-section button', { text: 'Import all' });
    await page.waitFor(`/Imported ${records - 1} monument/.test(document.getElementById('statusLine').textContent)`, 'imported');
    assert.equal(await page.count('#libList li.lib-missing'), 0);
    assert.ok(fs.existsSync(stageFile('sunlit_glade')));
    assert.deepEqual(page.errors, []);
  });

  it('generates a cave from a scenario in the New dialog and carves a tunnel with the ⛏ tool', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#newBtn');
    await page.click('#dialogBody .seg-btn', { text: 'Cave from scenario' });
    await page.waitFor(`document.querySelector('#dialogBody .cave-preview canvas')`, 'cave preview drawn');
    await page.eval(`(() => { const f = [...document.querySelectorAll('#dialogBody .fields')][2].querySelectorAll('input');
      f[0].value = 'ui'; f[0].dispatchEvent(new Event('input')); f[2].value = 'ui_cave'; f[2].dispatchEvent(new Event('input')); })()`);
    await page.click('#dialogOk');
    await page.waitFor(`${APP}.state.stage && ${APP}.state.stage.id === 'ui_cave'`, 'cave opened');
    let s = await stage(page);
    assert.equal(s.kind, 'cave');
    assert.deepEqual(await page.eval(`${APP}.state.validation.errors`), []);
    // carve along the solid rock of the west edge
    const rock = Object.keys(s.legend.base).find((k) => s.legend.base[k] === 'rock_wall')!;
    assert.equal(s.layers.base[3][1], rock);
    await page.key('1');
    await page.key('T');
    await page.click('#palette .swatch', { text: 'Cave floor' });
    await drag(page, 'map', [1, 3], [1, 12]);
    s = await stage(page);
    const floor = Object.keys(s.legend.base).find((k) => s.legend.base[k] === 'cave_floor')!;
    assert.equal(s.layers.base[3][1], floor, 'the start is carved');
    assert.equal(s.layers.base[12][1], floor, 'the end is carved');
    assert.match(await page.text('#statusLine'), /Carved a \d+-wide tunnel/);
    assert.deepEqual(page.errors, []);
  });
});
