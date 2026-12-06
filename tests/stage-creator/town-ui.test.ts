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
 * End-to-end tests of the 2D town layout editor (/towns): headless Chrome against a temporary copy of data/,
 * with real mouse events on the side-view canvas. Skipped (not failed) when no Chrome / Chromium is installed.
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
const APP = 'window.TownApp';
const townFile = (id: string) => path.join(env!.root, 'data', 'master', 'BaseCampaign', 'towns', `${id}.json`);

function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip(SKIP);
  return false;
}

const frames = (page: Page, n = 3) =>
  page.eval(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
const town = (page: Page) => page.eval<any>(`${APP}.state.town`);

async function mouse(page: Page, type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', p: { x: number; y: number }) {
  await page.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
}
async function point(page: Page, x: number, y: number) {
  await frames(page);
  const p = await page.eval<{ x: number; y: number } | null>(`${APP}.view.cellPoint(${x}, ${y})`);
  assert.ok(p, `no point for ${x},${y}`);
  return p!;
}
/** Drags with only two pointer samples (a fast drag) so tools must fill the columns in between. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const a = await point(page, from[0], from[1]);
  const b = await point(page, to[0], to[1]);
  await mouse(page, 'mouseMoved', a);
  await mouse(page, 'mousePressed', a);
  await mouse(page, 'mouseMoved', b);
  await mouse(page, 'mouseReleased', b);
  await frames(page);
}
const click = (page: Page, x: number, y: number) => drag(page, [x, y], [x, y]);
const inked = (page: Page, id: string) =>
  page.eval<number>(`(() => { const c = document.getElementById('${id}'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const seen = new Set(); for (let i = 0; i < d.length; i += 4 * 97) seen.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return seen.size; })()`);

describe('Town layout editor UI (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-creator-towns-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    const server = createStageCreatorServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const browser = await Browser.launch(exe, { width: 1600, height: 950 });
    const page = await browser.newPage({ width: 1600, height: 950 });
    env = { root, base: `http://127.0.0.1:${addr.port}/`, browser, page, server };
    await page.goto(env.base + 'towns#sun_dune_oasis');
    await page.waitFor(`${APP} && ${APP}.state.town && ${APP}.state.town.id === 'sun_dune_oasis'`, 'oasis loaded');
    await frames(page, 4);
  });
  after(async () => {
    if (!env) return;
    await env.browser.close();
    await new Promise<void>((resolve) => env!.server.close(() => resolve()));
    fs.rmSync(env.root, { recursive: true, force: true });
  });

  it('opens a proposed town with the side view drawn, its buildings listed and no page errors', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    assert.match(await page.text('#statusLine'), /Opened sun_dune_oasis — valid/);
    assert.ok((await inked(page, 'townCanvas')) > 8, 'town drawn');
    assert.ok((await page.count('#libList li')) >= 4);
    assert.match(await page.text('#elementsBody'), /Trig.s Fountain of Yufe/);
    assert.match(await page.text('#elementsBody'), /optional 70%/);
    assert.equal(await page.eval(`${APP}.isDirty()`), false);
    assert.deepEqual(page.errors, []);
  });

  it('creates a blank town layout from the New dialog', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#newBtn');
    await page.type('#dialogBody input.text', 'UI Hamlet');
    await page.click('#dialogOk');
    await page.waitFor(`${APP}.state.town && ${APP}.state.town.id === 'ui_hamlet'`, 'new town opened');
    const tw = await town(page);
    assert.deepEqual(tw.size, { width: 64, height: 14 });
    assert.deepEqual(tw.exits.map((e: any) => e.side), ['left', 'right']);
    assert.ok(fs.existsSync(townFile('ui_hamlet')));
  });

  it('drags the ground up (filling skipped columns), with undo', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const g = (await town(page)).ground[0];
    await page.key('g');
    await drag(page, [40, g + 3], [50, g + 3]);
    let tw = await town(page);
    assert.deepEqual(tw.ground.slice(40, 51), new Array(11).fill(g + 3));
    assert.equal(tw.ground[39], g);
    assert.match(await page.text('#valList'), /cannot be reached/, 'a 3-brick step cannot be climbed');
    await page.eval(`${APP}.undo()`);
    tw = await town(page);
    assert.equal(tw.ground[45], g);
    await page.eval(`${APP}.state.redo.length && document.getElementById('redoBtn').click()`);
    assert.equal((await town(page)).ground[45], g + 3);
  });

  it('lays stairs on both sides of the rise so the town is walkable again', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const g = (await town(page)).ground[0];
    await page.key('s');
    await drag(page, [37, g], [40, g]);
    await drag(page, [53, g], [50, g]);
    const tw = await town(page);
    assert.deepEqual(tw.stairs.map((s: any) => [s.x, s.y, s.run, s.dir]), [[38, g, 3, 'right'], [52, g, 3, 'left']]);
    const v = await page.eval<any>(`${APP}.state.validation`);
    assert.deepEqual(v.errors, []);
  });

  it('places a platform, a ladder up to it, an NPC place on it and a required building', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const g = (await town(page)).ground[0];
    await page.key('p');
    await drag(page, [10, g + 4], [16, g + 4]);
    await page.key('l');
    await drag(page, [12, g], [12, g + 4]);
    await page.key('n');
    await click(page, 14, g + 5);
    await page.key('b');
    await page.click('#palette .seg-btn', { text: 'Required' });
    await click(page, 25, g + 1);
    const tw = await town(page);
    assert.deepEqual(tw.platforms.map((p: any) => [p.x, p.y, p.w]), [[10, g + 4, 7]]);
    assert.deepEqual(tw.ladders.map((l: any) => [l.x, l.y0, l.y1]), [[12, g, g + 4]]);
    assert.deepEqual(tw.spots.map((s: any) => [s.kind, s.x, s.y]), [['npc', 14, g + 4]], 'snapped onto the platform');
    assert.equal(tw.buildings.length, 1);
    assert.equal(tw.buildings[0].required, true);
    assert.equal(tw.buildings[0].y, g);
    const reach = await page.eval<any>(`${APP}.state.reach.reachable`);
    assert.ok(reach[`14,${g + 4}`], 'the platform is reachable by the ladder');
    assert.equal(await page.text('#selTitle'), 'Building · House');
  });

  it('selects and drags a building along the street, then deletes it with Del', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const g = (await town(page)).ground[0];
    await page.key('v');
    const bx = (await town(page)).buildings[0].x;
    await drag(page, [bx + 1, g + 1], [bx + 6, g + 1]);
    assert.equal((await town(page)).buildings[0].x, bx + 5);
    await page.key('Delete');
    assert.equal((await town(page)).buildings.length, 0);
    await page.eval(`${APP}.undo()`);
    assert.equal((await town(page)).buildings.length, 1);
  });

  it('refuses production while there are errors, then saves a valid town as production ready', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const g = (await town(page)).ground[0];
    await page.key('m');
    // over the stairs: the statue straddles two heights, which is an error
    await click(page, 51, g + 2);
    assert.match(await page.text('#valList'), /not standing on ground or a platform/);
    await page.click('#statusSeg button', { text: 'Production ready' });
    assert.match(await page.text('#statusLine'), /Fix \d+ error/);
    assert.equal((await town(page)).status, 'draft');
    await page.eval(`${APP}.undo()`);
    // on the flat street it snaps down to the ground
    await click(page, 60, g + 6);
    const tw = await town(page);
    assert.deepEqual(tw.landmarks.map((l: any) => [l.key, l.y]), [['statue_of_val', g]]);
    assert.deepEqual((await page.eval<any>(`${APP}.state.validation`)).errors, []);
    await page.click('#statusSeg button', { text: 'Production ready' });
    await page.eval(`${APP}.save()`);
    await page.waitFor(`!${APP}.isDirty()`, 'saved');
    const stored = JSON.parse(fs.readFileSync(townFile('ui_hamlet'), 'utf8'));
    assert.equal(stored.status, 'production');
    assert.equal(stored.stairs.length, 2);
    assert.equal(stored.landmarks.length, 1);
    assert.deepEqual(page.errors, []);
  });
});
