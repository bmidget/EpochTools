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
    assert.ok((await page.text('#overlay .lib-filter')).includes('Heroes'));
    assert.ok((await page.text('#overlay .lib-filter')).includes('NPCs'));
    assert.ok((await page.text('#overlay .lib-filter')).includes('Monsters'));
    await page.eval(`document.getElementById('overlay').hidden = true`);

    // Prompt Generator works even with no Gemini API key
    await page.eval(`document.getElementById('promptGenBtn').click()`);
    await page.waitFor(`document.getElementById('promptStudioOutput') !== null`, 'prompt studio modal');
    assert.ok(await page.eval(`document.getElementById('promptStyleFile') !== null`), 'style reference file input present');
    const heroOut = await page.eval(`document.getElementById('promptStudioOutput').value`);
    assert.ok(String(heroOut).includes('Use the attached image as inspiration for style but follow the description and rules.'));
    await page.eval(`[...document.querySelectorAll('#overlay .seg button')].find((b) => b.textContent.includes('Clothing / Gear')).click()`);
    const gearOut = await page.eval(`document.getElementById('promptStudioOutput').value`);
    assert.ok(String(gearOut).includes('SLOT: CLOAK'));
    assert.ok(String(gearOut).includes('Use the attached image as inspiration for style but follow the description and rules.'));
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
    // the timeline is laid out on the next frame: click once the stop exists
    await page.waitFor(`(() => { const s = document.querySelectorAll('.tl-stop')[1]; if (!s) return false; s.click(); return true; })()`, 'second stop');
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
  it('Girl start: pair placement, cut check with automatic fixes, grips and the grip editor', async (t) => {
    if (!guard(t)) return;
    if (!fs.existsSync(path.join(env!.root, 'data/playground/sprites/Imported/pg_ai_layers_mxc53jt6/import.json'))) {
      t.skip('no legacy Girl start puppet in data/playground');
      return;
    }
    const { page, base } = env!;
    await page.goto(`${base}/?puppet=pg_ai_layers_mxc53jt6&step=outfit`);
    await page.waitFor(`document.querySelectorAll('.garment-row').length >= 6`, 'garments of Girl start', 120000);
    assert.match(await page.text('#inspector'), /Placement check/);
    // boots are fitted one at a time
    await page.eval(`[...document.querySelectorAll('.garment-row')].find((r) => r.textContent.includes('Shoes')).click()`);
    await page.waitFor(`[...document.querySelectorAll('#stepControls .seg button')].some((b) => b.textContent === 'Left')`, 'pair selector');
    await page.eval(`[...document.querySelectorAll('#stepControls .seg button')].find((b) => b.textContent === 'Left').click()`);
    await page.waitFor(`window.__outfit.pieceSel !== null && [...document.querySelectorAll('#stepControls .num-row')].length === 1`, 'one boot selected, exact offsets');
    assert.ok(await page.eval(`[...document.querySelectorAll('#stepControls button')].some((b) => b.textContent.includes('Snap to body'))`));
    // boots replace the bare feet while worn
    assert.match(await page.text('.replace-row'), /Replaces the body under it[\s\S]*foot L/);
    // the clothing layer stack of this view, top first: her long hair is below the cloak
    const stack = await page.eval(`[...document.querySelectorAll('.stack-row .slot-name b')].map((b) => b.textContent)`) as string[];
    assert.ok(stack.indexOf('Hair') > stack.indexOf('Jacket / cloak'), stack.join(' > '));
    // the example image is the finished character attached at import
    await page.eval(`[...document.querySelectorAll('#toolbar button')].find((b) => b.textContent.includes('Example')).click()`);
    await page.waitFor(`window.__outfit.refImg?.key === '__example__'`, 'example image');
    assert.ok(await page.eval(`[...document.querySelectorAll('#toolbar button')].some((b) => b.textContent.includes('Pan'))`), 'pan tool');
    // joints: the hand axes, finger regions and the rig check
    await step(page, 'Joints & motion');
    await page.waitFor(`document.querySelector('#stepControls')?.textContent.includes('Hands & grips') && document.querySelector('#inspector')?.textContent.includes('Rig check')`, 'hands & rig check', 120000);
    assert.match(await page.text('#inspector'), /Bones point the right way/);
    assert.match(await page.text('#stepControls'), /Arms & legs vs the body/);
    // cut: hand-placed seams far from the automatic cut are flagged and fixed in one click
    await step(page, 'Cut & define parts');
    await page.waitFor(`document.querySelector('#inspector')?.textContent.includes('Cut check')`, 'cut check', 120000);
    assert.ok(await page.eval(`[...document.querySelectorAll('#stepControls button')].some((b) => b.textContent.includes('Hip line through the crotch'))`), 'freehand hip line');
    const orig = JSON.parse(fs.readFileSync(path.resolve('tests/puppet-maker/fixtures/girl-start-original.json'), 'utf8'));
    await page.eval(`(async () => { const id = (await (await fetch('/api/library')).json()).sessions[0].id; await fetch('/api/import/sessions/' + id + '/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cut: { front: ${JSON.stringify(orig.cut.front)} } }) }); })()`);
    await page.goto(`${base}/`);
    await page.waitFor(`!!document.querySelector('#steps li')`, 'reloaded');
    await step(page, 'Cut & define parts');
    await page.waitFor(`[...document.querySelectorAll('#inspector button')].some((b) => b.textContent.includes('Use automatic for all flagged'))`, 'flagged seams', 120000);
    await page.eval(`[...document.querySelectorAll('#inspector button')].find((b) => b.textContent.includes('Use automatic for all flagged')).click()`);
    await page.waitFor(`document.querySelector('#inspector').textContent.includes('agree with the automatic cut')`, 'checks cleared', 120000);
    // animations: off-hand shield, hand-frame clips, the grip editor
    await step(page, 'Animations');
    await page.waitFor(`document.querySelectorAll('.clip-row').length > 20`, 'animations', 60000);
    await page.eval(`[...document.querySelectorAll('.clip-row')].find((r) => r.textContent.includes('Shield guard')).click()`);
    await page.waitFor(`document.querySelectorAll('.tl-stop').length === 4`, 'shield timeline');
    assert.match(await page.text('#inspector'), /off-hand: shield/);
    await page.eval(`[...document.querySelectorAll('.clip-row')].find((r) => r.textContent.includes('Sword idle')).click()`);
    await page.waitFor(`document.querySelectorAll('.tl-stop').length === 2`, 'sword timeline');
    const clickWhenReady = (expr: string, what: string) => page.waitFor(`(() => { const el = ${expr}; if (!el) return false; el.click(); return true; })()`, what);
    await clickWhenReady(`document.querySelectorAll('.tl-stop')[0]`, 'first stop');
    await clickWhenReady(`[...document.querySelectorAll('#toolbar button')].find((b) => b.textContent.includes('Grip'))`, 'grip button');
    await page.waitFor(`document.querySelector('#inspector').textContent.includes('Grip: Iron Sword') && window.__anim.info?.items?.length === 1`, 'grip editor and the drawn sword', 30000);
    assert.deepEqual(page.errors, []);
  });
  it('Girl start face: brows, and a mouth cut from her example image', async (t) => {
    if (!guard(t)) return;
    if (!fs.existsSync(path.join(env!.root, 'data/playground/sprites/Imported/pg_ai_layers_mxc53jt6/import.json'))) {
      t.skip('no legacy Girl start puppet in data/playground');
      return;
    }
    const { page, base } = env!;
    await page.goto(`${base}/?puppet=pg_ai_layers_mxc53jt6&step=face`);
    await page.waitFor(`[...document.querySelectorAll('.feature-tabs button')].some((b) => b.textContent.startsWith('Brows'))`, 'face tabs', 120000);
    assert.ok(await page.eval(`[...document.querySelectorAll('.set-tile.on')].some((t) => t.textContent.includes('Girl start eyes'))`), 'her eyes come from the example');
    await page.eval(`[...document.querySelectorAll('.feature-tabs button')].find((b) => b.textContent.startsWith('Brows')).click()`);
    await page.waitFor(`[...document.querySelectorAll('.set-tile')].some((t) => t.textContent.includes('Thin'))`, 'brow styles');
    await page.eval(`[...document.querySelectorAll('.feature-tabs button')].find((b) => b.textContent.startsWith('Mouth')).click()`);
    await page.waitFor(`[...document.querySelectorAll('#stepControls button')].some((b) => b.textContent.includes('Cut mouth'))`, 'cut from the picture');
    await page.eval(`[...document.querySelectorAll('#stepControls button')].find((b) => b.textContent.includes('Cut mouth')).click()`);
    await page.waitFor(`!!window.__face.pick?.img`, 'the example image in the canvas');
    await page.eval(`(() => { const k = window.__face.pick; k.zoom = 6; const c = window.__face.canvas; const dpr = devicePixelRatio || 1; const p = window.__face.picToClient(791, 399); const b = c.getBoundingClientRect(); k.panX -= (p.x - (b.left + b.width / 2)) * dpr; k.panY -= (p.y - (b.top + b.height / 2)) * dpr; })()`);
    const a = await page.eval<{ x: number; y: number }>(`window.__face.picToClient(760, 380)`);
    const b = await page.eval<{ x: number; y: number }>(`window.__face.picToClient(822, 418)`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x, y: a.y });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 6; i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: 1 });
    await page.waitFor(`window.__face.pick?.preview && !window.__face.pick.busy`, 'derived expressions', 30000);
    assert.ok(await page.eval(`document.querySelectorAll('#strip figure').length >= 8`), 'every expression previewed');
    await page.eval(`(() => { const i = [...document.querySelectorAll('#stepControls input[type=text]')][0]; i.value = 'lips_ui'; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.eval(`[...document.querySelectorAll('#stepControls button')].find((b) => b.textContent.includes('Save & put on the head')).click()`);
    await page.waitFor(`(async () => { const s = (await (await fetch('/api/library')).json()).sessions[0]; const d = await (await fetch('/api/import/sessions/' + s.id)).json(); return d.settings.meta?.features?.mouth?.set === 'lips_ui'; })()`, 'the new set on her head', 30000);
    assert.equal(await page.eval(`window.__face.pick`), null);
    assert.deepEqual(page.errors, []);
  });
});
