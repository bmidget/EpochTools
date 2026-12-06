import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { createPuppetMakerServer } from '../../packages/puppet-maker/src/server.ts';
import { Browser, findChrome, type Page } from '../helpers/cdp.ts';

/**
 * End-to-end: a headless Chrome drives the single Create / Edit workspace against a temporary
 * copy of data/. Skipped when no Chrome / Chromium is installed (set CHROME_PATH to run).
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
const step = (page: Page, title: string) => page.eval(`[...document.querySelectorAll('#steps li:not(.group)')].find((l) => l.textContent.includes(${JSON.stringify(title)})).click()`);

function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip(SKIP);
  return false;
}

describe('Puppet Maker studio UI (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puppet-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    const server = createPuppetMakerServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const browser = await Browser.launch(exe, { width: 1500, height: 950 });
    const page = await browser.newPage({ width: 1500, height: 950 });
    env = {
      root,
      base: `http://127.0.0.1:${addr.port}`,
      browser,
      page,
      close: async () => {
        await browser.close();
        await new Promise<void>((r) => server.close(() => r()));
        fs.rmSync(root, { recursive: true, force: true });
      },
    };
  });
  after(async () => {
    await env?.close();
  });

  it('opens a master puppet read-only: build steps locked, animations, face and outfit render', async (t) => {
    if (!guard(t)) return;
    const { page, base } = env!;
    await page.goto(`${base}/?puppet=mortimer`);
    await page.waitFor(`!!document.querySelector('#animCanvas') && !document.querySelector('#animCanvas').hidden`, 'animation canvas');
    await page.waitFor(`document.querySelectorAll('.clip-row').length > 20`, 'animation set list');
    assert.match(await page.text('#docChip'), /master · read-only/i);
    assert.equal(await page.eval(`[...document.querySelectorAll('#steps li.locked')].length`), 5, 'the five build steps are locked');
    // play a clip with a prop
    await page.eval(`[...document.querySelectorAll('.clip-row')].find((r) => r.textContent.includes('Open treasure chest')).click()`);
    await page.waitFor(`document.querySelectorAll('.tl-stop').length === 6`, 'chest timeline');
    await step(page, 'Face');
    await page.waitFor(`!!document.querySelector('#faceCanvas') && document.querySelectorAll('.set-tile').length > 4`, 'face editor');
    assert.match(await page.text('#stepControls'), /Legacy face/);
    await step(page, 'Outfit');
    await page.waitFor(`document.querySelector('#stepControls').textContent.includes('single_image')`, 'outfit composition');
    assert.deepEqual(page.errors, []);
  });

  it('lists everything in the library and keeps AI off until a key is added', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.eval(`document.getElementById('libraryBtn').click()`);
    await page.waitFor(`document.querySelectorAll('.lib-tile').length >= 3`, 'library tiles');
    assert.ok((await page.text('#overlay')).includes('Master puppets (read-only)'));
    await page.eval(`document.getElementById('overlay').hidden = true`);
    assert.match(await page.text('#aiBtn'), /no key/);
    await page.eval(`document.getElementById('aiBtn').click()`);
    await page.waitFor(`document.getElementById('overlay').textContent.includes('No key yet')`, 'AI panel');
    assert.equal(await page.eval(`[...document.querySelectorAll('#overlay button')].find((b) => b.textContent.includes('Generate')).disabled`), true);
    // a key lives only in this browser
    await page.eval(`(() => { const i = document.querySelector('#overlay input[type=password]'); i.value = 'AIza' + 'k'.repeat(35); [...document.querySelectorAll('#overlay button')].find((b) => b.textContent === 'Save key').click(); })()`);
    await page.waitFor(`document.getElementById('aiBtn').textContent.includes('key set')`, 'badge shows the key');
    assert.equal(await page.eval(`localStorage.getItem('puppetMaker.gemini.key').length`), 39);
    assert.equal(await page.eval(`[...document.querySelectorAll('#overlay button')].find((b) => b.textContent.includes('Generate')).disabled`), false);
    await page.eval(`[...document.querySelectorAll('#overlay button')].find((b) => b.textContent.includes('Forget key')).click()`);
    await page.waitFor(`document.getElementById('aiBtn').textContent.includes('no key')`, 'key forgotten');
    await page.eval(`document.getElementById('overlay').hidden = true`);
  });

  it('edits a clip: add a stop, retime it, save it to the playground', async (t) => {
    if (!guard(t)) return;
    const { page, root } = env!;
    await step(page, 'Animations');
    await page.waitFor(`document.querySelectorAll('.clip-row').length > 20`, 'animation list');
    await page.eval(`[...document.querySelectorAll('.clip-row')].find((r) => r.textContent.includes('Nod')).click()`);
    await page.waitFor(`document.querySelectorAll('.tl-stop').length === 4`, 'nod timeline');
    await page.eval(`[...document.querySelectorAll('.tl-head button')].find((b) => b.textContent.includes('+ Stop')).click()`);
    await page.waitFor(`document.querySelectorAll('.tl-stop').length === 5`, 'new stop');
    // set the new stop's hold in the inspector
    await page.eval(`(() => { const card = [...document.querySelectorAll('#inspector .card')].find((c) => c.querySelector('h4')?.textContent.startsWith('Stop ')); const lbl = [...card.querySelectorAll('.lbl')].find((l) => l.textContent.startsWith('Hold')); const i = lbl.nextElementSibling; i.value = '0.75'; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.waitFor(`[...document.querySelectorAll('#inspector button')].some((b) => b.textContent.includes('Save') && !b.disabled)`, 'save enabled');
    await page.eval(`[...document.querySelectorAll('#inspector button')].find((b) => b.textContent.includes('Save')).click()`);
    const file = path.join(root, 'data/playground/sprites/Animations/clips.json');
    const end = Date.now() + 10000;
    while (!fs.existsSync(file) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).clips.find((c: { id: string }) => c.id === 'nod');
    assert.equal(saved.stops.length, 5);
    assert.ok(saved.stops.some((s: { hold: number }) => s.hold === 0.75));
    assert.deepEqual(page.errors, []);
  });

  it('opens a layered playground puppet: outfit fit, face editing and the live preview', async (t) => {
    if (!guard(t)) return;
    const { page, base } = env!;
    const hasHero = fs.existsSync(path.join(env!.root, 'data/playground/sprites/Imported/pg_hero_man/import.json'));
    if (!hasHero) {
      t.skip('no layered example puppet in data/playground');
      return;
    }
    await page.goto(`${base}/?puppet=pg_hero_man&step=outfit`);
    await page.waitFor(`document.querySelectorAll('.garment-row').length >= 6`, 'garments of the sheet', 90000);
    assert.match(await page.text('#stepControls'), /layered/);
    await page.waitFor(`!document.getElementById('liveDock').hidden && document.querySelector('.dock-msg').textContent.includes('garment')`, 'live preview with garments', 30000);
    await step(page, 'Face');
    await page.waitFor(`document.querySelectorAll('.set-tile').length > 4`, 'face sets');
    await page.eval(`[...document.querySelectorAll('.set-tile')].find((t) => t.textContent.includes('Round')).click()`);
    await page.waitFor(`document.querySelector('#inspector').textContent.includes('Round')`, 'eyes set applied', 30000);
    await step(page, 'Animations');
    await page.waitFor(`document.querySelectorAll('.clip-row').length > 20`, 'animations');
    await page.eval(`[...document.querySelectorAll('.clip-row')].find((r) => r.textContent.includes('Open door')).click()`);
    await page.waitFor(`document.querySelectorAll('.tl-stop').length === 5`, 'door timeline');
    // limb depth & reach targets are edited per stop
    await page.eval(`[...document.querySelectorAll('.tl-stop')][1].click()`);
    await page.waitFor(`[...document.querySelectorAll('#inspector .lbl')].some((l) => l.textContent.startsWith('Reach R'))`, 'reach inputs');
    assert.ok(await page.eval(`[...document.querySelectorAll('#inspector select')].some((s) => [...s.options].some((o) => o.value === 'face'))`), 'depth selects');
    // height & lineup
    await step(page, 'Height & lineup');
    await page.waitFor(`document.querySelector('.big-height')?.textContent.includes('5′ 11″')`, 'height of the example hero', 30000);
    await page.eval(`(() => { const i = [...document.querySelectorAll('#stepControls input')].find((x) => x.placeholder.includes('64in')); i.value = ${JSON.stringify(`6'1"`)}; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.waitFor(`document.querySelector('.big-height')?.textContent.includes('6′ 1″')`, 'height edited', 30000);
    // an imported puppet reopens its recipe: the height goes into the session (saved with Save)
    await page.waitFor(`!window.__size.draft && window.__size.host?.puppet?.height?.feet === 6`, 'height applied to the draft puppet', 30000);
    const built = await page.eval(`JSON.stringify({ h: window.__size.host.puppet.height, size: window.__size.host.puppet.size.height, rig: window.__size.host.puppet.rig.height, crown: window.__size.host.puppet.rig.crown || 0 })`);
    const b = JSON.parse(built as string);
    assert.deepEqual(b.h, { feet: 6, inches: 1 });
    assert.ok(Math.abs(b.size - 73 * 0.0254 * (b.rig / (b.crown || b.rig))) < 0.002, built as string);
    assert.deepEqual(page.errors, []);
  });
});
