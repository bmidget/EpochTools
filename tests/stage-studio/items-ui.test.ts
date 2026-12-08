import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { encodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import { createStageStudioServer } from '../../packages/stage-studio/src/server.ts';
import { Browser, findChrome, type Page } from '../helpers/cdp.ts';

/**
 * End-to-end: the Stage Studio's Items mode in headless Chrome against a temporary copy of data/ — library,
 * editing with sliders, saving, creating from an archetype, prompts (with Gemini stubbed in the page), JSON import,
 * placing items in a town layout and the production gate. Skipped when no Chrome / Chromium is installed.
 */

interface Env { root: string; base: string; browser: Browser; page: Page; close: () => Promise<void> }
let env: Env | null = null;
const SKIP = 'No Chrome / Chromium found (set CHROME_PATH to run the UI tests).';
const ITEMS = 'window.StageItems';
const P = 'window.__stageStudio.preview';
const file = (...p: string[]) => path.join(env!.root, 'data', 'master', ...p);
const readItem = (id: string) => JSON.parse(fs.readFileSync(file('BaseCampaign', 'placeables', `${id}.json`), 'utf8'));

function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip(SKIP);
  return false;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function mouse(page: Page, type: string, x: number, y: number) {
  await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}

/** A white picture with a red triangle, as a data URL (what an image model might return). */
function pngDataUrl(): string {
  const w = 96, h = 128;
  const data = new Uint8Array(w * h * 4).fill(255);
  for (let y = 16; y < h - 8; y++) for (let x = 0; x < w; x++) {
    if (Math.abs(x - w / 2) < ((y - 16) / (h - 24)) * (w / 2 - 8)) { const i = (y * w + x) * 4; data[i] = 190; data[i + 1] = 50; data[i + 2] = 40; }
  }
  return Buffer.from(encodePng({ width: w, height: h, data })).toString('base64');
}

describe('Stage Studio — Items mode (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'items-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    const server = createStageStudioServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const browser = await Browser.launch(exe, { width: 1700, height: 1050 });
    const page = await browser.newPage({ width: 1700, height: 1050 });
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
    await page.waitFor(`${ITEMS} && ${ITEMS}.state.loaded`, 'items loaded', 20000);
  });
  after(async () => { if (env) await env.close(); });

  it('shows items on the stage in Foliage mode and switches to the Items workspace', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const stats = await page.waitFor<any>(`${P}.placeableStats().total > 0 && ${P}.placeableStats()`, 'items scattered');
    assert.ok(stats.scatter > 0 && stats.drafts > 0, 'draft items scatter in the wild scene');
    await page.click('#modeSwitch .seg-btn[data-mode="items"]');
    await page.waitFor(`!document.getElementById('itemsLibrary').hidden && document.querySelectorAll('#itemsList .lib-row').length >= 14`, 'library');
    assert.equal(await page.eval('document.getElementById("windPanel").hidden'), true, 'foliage panels hide');
    assert.equal(await page.eval('document.getElementById("foliageControls").hidden'), true);
    await page.type('.lib-search', 'lamp');
    assert.equal(await page.count('#itemsList .lib-row'), 1, 'search filters');
    await page.type('.lib-search', '');
  });

  it('edits an item with sliders, previews it live and saves', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#itemsList .lib-row[data-id="oak_barrel"]');
    await page.waitFor(`${ITEMS}.state.work && ${ITEMS}.state.work.id === 'oak_barrel' && !!document.getElementById('soloCanvas')`, 'inspector');
    await page.waitFor(`!!document.querySelector('.field[data-path="visual.procedural.params.count"] input.num')`, 'count slider');
    await page.type('.field[data-path="visual.procedural.params.count"] input.num', '3');
    await page.waitFor(`${ITEMS}.state.work.visual.procedural.params.count === 3`, 'edit applied');
    await page.waitFor(`${P}.debugState().pl.items['oak_barrel'].visual.procedural.params.count === 3`, 'the preview gets the working copy');
    assert.equal(await page.eval('document.getElementById("itemSaveBtn").disabled'), false, 'dirty → save enabled');
    await page.key('z'); // plain z does nothing
    await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
    await page.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
    await page.waitFor(`${ITEMS}.state.work.visual.procedural.params.count === 1`, 'undo');
    await page.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }))`);
    await page.waitFor(`${ITEMS}.state.work.visual.procedural.params.count === 3`, 'redo');
    await page.click('#itemSaveBtn');
    await page.waitFor(`document.getElementById('itemSaveBtn').disabled`, 'saved');
    assert.equal(readItem('oak_barrel').visual.procedural.params.count, 3);
  });

  it('creates an item from an archetype', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('.lib-actions button', { text: 'New' });
    await page.click('.arch-card[data-archetype="tent"]');
    await page.click('#newCreateBtn');
    await page.waitFor(`${ITEMS}.state.selected === 'tent'`, 'created');
    const item = readItem('tent');
    assert.equal(item.status, 'draft');
    assert.equal(item.visual.procedural.archetype, 'tent');
    assert.deepEqual(item.contexts, ['world']);
  });

  it('builds an editable prompt and logs it as a request when copied', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#itemsList .lib-row[data-id="cache_chest"]');
    await page.waitFor(`${ITEMS}.state.selected === 'cache_chest'`, 'selected');
    await page.click('#inspTabs .insp-tab[data-tab="prompts"]');
    await page.waitFor(`!!document.getElementById('promptText')`, 'prompt box');
    const text = await page.eval<string>(`document.getElementById('promptText').value`);
    assert.match(text, /Hidden Cache/);
    assert.match(text, /DELIVERABLES/);
    await page.click('.mode-row .seg-btn', { text: 'Data' });
    await page.waitFor(`/"placeable"/.test(document.getElementById('promptText').value)`, 'data prompt');
    await page.type('#promptText', 'My own prompt for the agent.');
    await page.waitFor(`document.getElementById('promptEditedChip').textContent.indexOf('edited') >= 0`, 'edited');
    await page.click('.prompt-actions button', { text: 'Copy' });
    await page.waitFor(`(${ITEMS}.state.work.requests || []).length === 1`, 'request logged');
    const saved = readItem('cache_chest');
    assert.equal(saved.requests[0].kind, 'data');
    assert.equal(saved.requests[0].prompt, 'My own prompt for the agent.');
    assert.equal(saved.requests[0].status, 'open');
  });

  it('sends an art prompt to Gemini (stubbed) and drops the image into a slot', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const img = pngDataUrl();
    await page.eval(`(() => {
      const real = window.fetch;
      window.__geminiCalls = [];
      window.fetch = (url, init) => {
        if (String(url).indexOf('generativelanguage.googleapis.com') >= 0) {
          window.__geminiCalls.push({ url: String(url), headers: init && init.headers, body: init && init.body });
          return Promise.resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: ${JSON.stringify(img)} } }] }, finishReason: 'STOP' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return real(url, init);
      };
    })()`);
    await page.click('.mode-row .seg-btn', { text: 'Art' });
    await page.waitFor(`!!document.getElementById('aiKeyInput')`, 'ai settings');
    await page.type('#aiKeyInput', 'AIzaTEST_key_000000000000000000000000000');
    await page.click('.ai-settings button', { text: 'Save key' });
    await page.waitFor(`window.StageAI.status().hasKey`, 'key saved');
    assert.equal(await page.eval(`localStorage.getItem('stageStudio.gemini.key')`), 'AIzaTEST_key_000000000000000000000000000', 'key stays in this browser');
    await page.eval(`(() => { const s = [...document.querySelectorAll('.prompt-opts select')][0]; s.value = 'sci_fi:open'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.waitFor(`/sci_fi_open\\.png/.test(document.getElementById('promptText').value)`, 'single-slot prompt');
    await page.click('#sendGeminiBtn');
    await page.click('.modal-foot button', { text: 'Send' });
    await page.waitFor(`!!document.querySelector('.result-cell button')`, 'gemini answer', 20000);
    const call = await page.eval<any>(`window.__geminiCalls[0]`);
    assert.match(call.url, /:generateContent$/);
    assert.equal(call.headers['x-goog-api-key'], 'AIzaTEST_key_000000000000000000000000000');
    const body = JSON.parse(call.body);
    assert.deepEqual(body.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
    assert.equal(body.contents[0].parts.length, 2, 'prompt + procedural reference image');
    await page.click('.result-cell button', { text: 'Use as' });
    await page.waitFor(`(() => { const it = ${ITEMS}.state.items['cache_chest']; return it && it.visual.stateSprites && it.visual.stateSprites.open; })()`, 'sprite saved', 20000);
    const saved = readItem('cache_chest');
    assert.equal(saved.visual.mode, 'sprite');
    assert.equal(saved.visual.stateSprites.open, 'Placeables/cache_chest/open');
    assert.ok(fs.existsSync(file('Sprites', 'Placeables', 'cache_chest', 'open.png')));
    assert.ok(saved.requests.some((r: any) => r.kind === 'art' && r.via === 'gemini' && r.status === 'done'), 'the art request was closed by the import');
  });

  it('imports a JSON bundle through the review dialog', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const bundle = { placeable: { id: 'well_of_wishes', name: 'Well of Wishes', contexts: ['town'], description: 'Coins glint at the bottom of this well.', visual: { mode: 'procedural', procedural: { archetype: 'well' } } } };
    await page.eval(`${ITEMS}.openImportDialog({ tab: 'json', text: ${JSON.stringify(JSON.stringify(bundle))} })`);
    await page.click('#importReviewBtn');
    await page.waitFor(`!!document.querySelector('.review-row')`, 'review');
    assert.match(await page.text('.review-row'), /new/);
    await page.click('#importCommitBtn');
    await page.waitFor(`${ITEMS}.state.selected === 'well_of_wishes'`, 'imported');
    assert.equal(readItem('well_of_wishes').status, 'draft');
  });

  it('places an item in a town layout by clicking the street and saves the layout', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#sceneSwitch .seg-btn[data-scene="town"]');
    await page.waitFor(`${P}.sceneKind() === 'town' && ${ITEMS}.state.town`, 'town scene', 20000);
    await page.eval(`(() => { const s = document.getElementById('townSelect'); s.value = 'sun_dune_oasis'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.waitFor(`${ITEMS}.state.town.id === 'sun_dune_oasis' && ${P}.townScene() && ${P}.townScene().id === 'sun_dune_oasis'`, 'oasis', 20000);
    assert.equal(await page.eval(`document.getElementById('biomeSelect').value`), 'desert', 'the town biome is applied');
    const before = await page.eval<number>(`${ITEMS}.state.town.props.length`);
    await page.click('#itemsList .lib-row[data-id="street_bench"]');
    await page.waitFor(`${ITEMS}.state.selected === 'street_bench'`, 'bench');
    await page.click('#townPlaceBtn');
    await page.waitFor(`${P}.placingPlaceable() === 'street_bench'`, 'placing');
    const r = await page.eval<any>(`(() => { const b = document.getElementById('stage-canvas').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()`);
    await mouse(page, 'mouseMoved', r.x + r.w * 0.55, r.y + r.h * 0.75);
    await sleep(100);
    await mouse(page, 'mousePressed', r.x + r.w * 0.55, r.y + r.h * 0.75);
    await mouse(page, 'mouseReleased', r.x + r.w * 0.55, r.y + r.h * 0.75);
    await page.waitFor(`${ITEMS}.state.town.props.length === ${before + 1}`, 'prop added');
    const prop = await page.eval<any>(`${ITEMS}.state.town.props[${before}]`);
    assert.equal(prop.placeableId, 'street_bench');
    assert.equal(prop.depth, 'street');
    assert.ok(Number.isInteger(prop.y), 'snapped to a surface');
    assert.equal(await page.eval(`document.getElementById('townSaveBtn').disabled`), false);
    await page.click('#townSaveBtn');
    await page.waitFor(`document.getElementById('townSaveBtn') && document.getElementById('townSaveBtn').disabled`, 'town saved');
    const town = JSON.parse(fs.readFileSync(file('BaseCampaign', 'towns', 'sun_dune_oasis.json'), 'utf8'));
    assert.ok(town.props.some((p: any) => p.id === prop.id && p.x === prop.x && p.y === prop.y));
    const placed = await page.eval<any>(`${P}.placeableStats()`);
    assert.equal(placed.props, before + 1, 'the stage shows every prop of the layout');
  });

  it('promotes a complete item to production from the Checks tab', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#itemsList .lib-row[data-id="flower_box"]');
    await page.waitFor(`${ITEMS}.state.selected === 'flower_box'`, 'selected');
    await page.click('#inspTabs .insp-tab[data-tab="checks"]');
    await page.waitFor(`!!document.getElementById('promoteBtn') && !document.getElementById('promoteBtn').disabled`, 'promote enabled');
    await page.click('#promoteBtn');
    await page.waitFor(`${ITEMS}.state.work && ${ITEMS}.state.work.status === 'production'`, 'promoted');
    assert.equal(readItem('flower_box').status, 'production');
    await page.click('#itemsList .lib-row[data-id="well_of_wishes"]');
    await page.waitFor(`${ITEMS}.state.selected === 'well_of_wishes'`, 'selected');
    await page.click('#inspTabs .insp-tab[data-tab="size"]');
    await page.type('.field[data-path="description"] textarea', '');
    await page.click('#inspTabs .insp-tab[data-tab="checks"]');
    await page.waitFor(`!!document.getElementById('promoteBtn')`, 'checks');
    assert.equal(await page.eval(`document.getElementById('promoteBtn').disabled`), true, 'incomplete items cannot be promoted (no description)');
    assert.match(await page.text('.check-row.todo'), /Description/);
    assert.equal(await page.eval(`document.querySelector('#inspTabs .insp-tab[data-tab="size"]').classList.contains('has-todo') || document.querySelector('#inspTabs .insp-tab[data-tab="size"]').classList.contains('has-warning')`), true, 'the tab with the gap is marked');
  });

  it('ran without page errors', (t) => {
    if (!guard(t)) return;
    assert.deepEqual(env!.page.errors, []);
  });
});
