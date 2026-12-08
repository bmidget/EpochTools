import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { createImage, encodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import { createStageStudioServer } from '../../packages/stage-studio/src/server.ts';
import { Browser, findChrome, type Page } from '../helpers/cdp.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * World Objects maker UI (Stage Studio, headless Chrome) against a temporary copy of data/.
 * Skipped (not failed) when no Chrome / Chromium is installed; set CHROME_PATH to one.
 * Gemini is never called: the AI test stubs `fetch` for generativelanguage.googleapis.com.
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
const W = 'window.__worldObjects';
const P = 'window.__stageStudio.preview';
const overlayFile = () => path.join(env!.root, 'data', 'playground', 'stage', 'world-objects.json');

function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip(SKIP);
  return false;
}
const frames = (page: Page, n = 4) => page.eval(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);

/** A PNG on a flat white background (what the AI prompt asks for). */
function artPng(): string {
  const img = createImage(160, 200);
  for (let i = 0; i < img.width * img.height; i++) img.data.set([255, 255, 255, 255], i * 4);
  for (let y = 20; y < 190; y++) for (let x = 40; x < 120; x++) img.data.set(y < 60 ? [90, 160, 90, 255] : [150, 110, 70, 255], (y * img.width + x) * 4);
  return Buffer.from(encodePng(img)).toString('base64');
}

async function selectObject(page: Page, id: string) {
  await page.click(`#objList .obj-row[data-id="${id}"]`);
  await page.waitFor(`${W}.state.ui.selected === ${JSON.stringify(id)} && document.querySelector('#objSidebar .obj-head h2')`, `select ${id}`);
}

describe('World Objects maker UI (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wo-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    fs.rmSync(path.join(root, 'data', 'playground', 'stage'), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'data', 'playground', 'sprites', 'WorldObjects'), { recursive: true, force: true });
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
    await page.waitFor(`window.__stageStudio && window.__stageStudio.state.work && ${W} && ${W}.state.loaded`, 'workbench ready');
  });
  after(async () => { if (env) await env.close(); });

  it('starts in Foliage mode and switches to World Objects', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    assert.equal(await page.eval('document.body.classList.contains("mode-foliage")'), true);
    assert.equal(await page.eval(`getComputedStyle(document.getElementById('objLibrary')).display`), 'none');
    assert.ok(await page.eval<boolean>(`[...document.querySelectorAll('#propSelect optgroup')].some((g) => g.label === 'World objects')`), 'world objects are placeable props in foliage mode');
    await page.click('#modeObjects');
    await page.waitFor(`document.body.classList.contains('mode-objects') && document.querySelectorAll('#objList .obj-row').length > 50`, 'library');
    assert.equal(await page.eval(`getComputedStyle(document.getElementById('sidebar')).display`), 'none', 'foliage panels are hidden');
    assert.equal(await page.eval(`localStorage.getItem('stageStudio.mode')`), 'objects');
    const sc = await page.eval<any>(`${P}.getShowcase()`);
    assert.ok(sc && sc.id, 'the preview showcases the selected object');
    await frames(page, 6);
    const kinds = await page.eval<string[]>(`${P}.debugState().drawables.map((d) => d.kind)`);
    assert.ok(kinds.includes('woset') || kinds.includes('wo'), JSON.stringify(kinds.slice(0, 10)));
    assert.ok(!kinds.includes('inst'), 'foliage is hidden in the showcase');
    assert.match(await page.text('#validationCounts'), /world-objects\.json is valid/);
    // thumbnails get painted
    await page.waitFor(`document.querySelectorAll('#objList canvas[data-ok]').length > 20`, 'thumbnails');
  });

  it('filters and searches the library', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#objFilters .filter-chip[data-filter="monument"]');
    const ids = await page.eval<string[]>(`[...document.querySelectorAll('#objList .obj-row')].map((r) => r.dataset.id)`);
    assert.ok(ids.includes('harbor_ship') && !ids.includes('crate'), ids.join());
    await page.click('#objFilters .filter-chip[data-filter="all"]');
    try {
      await page.type('#objSearch', 'harbor_');
      const hits = await page.eval<string[]>(`[...document.querySelectorAll('#objList .obj-row')].map((r) => r.dataset.id)`);
      assert.deepEqual(hits.sort(), ['harbor_bell', 'harbor_pier', 'harbor_ship']);
      await page.type('#objSearch', 'fence iron');
      const both = await page.eval<string[]>(`[...document.querySelectorAll('#objList .obj-row')].map((r) => r.dataset.id)`);
      assert.deepEqual(both.sort(), ['orchard_iron_fence'], 'every word must match');
    } finally {
      await page.type('#objSearch', '');
    }
  });

  it('previews states, compares epochs and lights up at night', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await selectObject(page, 'harbor_ship');
    const opts = await page.eval<string[]>(`[...document.querySelectorAll('#objStateSelect option')].map((o) => o.value)`);
    assert.deepEqual(opts, ['docked', 'absent']);
    await page.eval(`(() => { const s = document.getElementById('objStateSelect'); s.value = 'absent'; s.dispatchEvent(new Event('change')); })()`);
    assert.equal(await page.eval(`${P}.getShowcase().state`), 'absent');
    await frames(page, 3);
    assert.equal(await page.eval(`${P}.debugState().drawables.filter((d) => d.showcase !== undefined).length`), 0, 'the empty berth draws no ship');
    await selectObject(page, 'campfire');
    await page.click('#objCompareBtn');
    await page.click('#objNightBtn');
    await frames(page, 4);
    const sc = await page.eval<any>(`${P}.getShowcase()`);
    assert.equal(sc.compare, true);
    assert.equal(sc.night, true);
    assert.equal(await page.eval(`new Set(${P}.debugState().drawables.filter((d) => d.showcase !== undefined).map((d) => d.showcase)).size`), 3, 'three epochs side by side');
    assert.ok((await page.eval<number>(`${P}.lights().length`)) >= 3, 'each fire is a light');
    await page.click('#objCompareBtn');
    await page.click('#objNightBtn');
  });

  it('animates the Great Falls live (stop-motion) and zooms the showcase with the wheel', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await selectObject(page, 'thunderfall_falls');
    await frames(page, 4);
    const snap = () => page.eval<string>(`JSON.stringify(${P}.debugState().drawables.filter((d) => d.kind === 'wofx').map((d) => d.item.pts[0]))`);
    const a = await snap();
    assert.ok(JSON.parse(a).length > 30, 'curtain pleats, sheets, foam, ripples are drawn');
    await page.eval('new Promise((r) => setTimeout(r, 250))');
    await frames(page, 2);
    assert.notEqual(await snap(), a, 'the water moves');
    const z0 = await page.eval<number>(`${P}.debugState().showcaseFrame.z`);
    await page.eval(`document.getElementById('stage-canvas').dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }))`);
    await frames(page, 2);
    assert.ok((await page.eval<number>(`${P}.debugState().showcaseFrame.z`)) < z0 - 1, 'zoomed in');
    await page.eval(`${P}.setShowcaseZoom(1)`);
  });

  it('rings the harbor bell live and bakes a still and a live base with framing', async (t) => {
    if (!guard(t)) return;
    const { page, root } = env!;
    await selectObject(page, 'harbor_bell');
    await page.eval(`(() => { const o = ${P}.getShowcase(); o.state = 'ringing'; o.epoch = 'fantasy'; ${P}.setShowcase(o); })()`);
    await frames(page, 4);
    const rig = () => page.eval<string>(`JSON.stringify(${P}.debugState().drawables.filter((d) => d.kind === 'wofx' && d.item.kind === 'card').map((d) => d.item.pts[0]))`);
    const a = await rig();
    assert.ok(JSON.parse(a).length >= 6, 'the bell and its sound rings are drawn as live cards');
    await page.eval('new Promise((r) => setTimeout(r, 300))');
    await frames(page, 2);
    assert.notEqual(await rig(), a, 'the bell swings');
    // bake: every epoch × state of the bell; the ringing states get a live base too
    const n = await page.eval<number>(`${W}.bakeObjects([${W}.state.work.objects.find((o) => o.id === 'harbor_bell')])`);
    assert.equal(n, 9, '3 epochs × (idle, ringing) stills + 3 live ringing bases');
    const dir = path.join(root, 'data', 'playground', 'sprites', 'WorldObjects', 'harbor_bell');
    assert.ok(fs.existsSync(path.join(dir, 'bake__fantasy__ringing__live.png')));
    assert.ok(!fs.existsSync(path.join(dir, 'bake__fantasy__idle__live.png')), 'a still bell has no live base');
    const fr = JSON.parse(fs.readFileSync(path.join(dir, 'bake__fantasy__ringing.json'), 'utf8'));
    assert.ok(Math.abs(fr.pivot[0] - 0.5) < 0.15 && fr.pivot[1] > 0.9 && fr.pivot[1] < 1.05, 'the bell stands at the bottom middle: ' + JSON.stringify(fr));
    assert.ok(fr.unitsPerImage > 2 && fr.unitsPerImage < 5, 'about as tall as the bell: ' + fr.unitsPerImage);
    // a tavern's still leaves its chimney smoke out; the falls keep their water
    const smoke = await page.eval<number>(`(() => { const d = ${W}.state.work.objects.find((o) => o.id === 'town_tavern'); const f = {}; ${P}.renderObjectImage(d, 'fantasy', 'default', 64, { frame: f }); return f.unitsPerImage; })()`);
    assert.ok(smoke > 0, 'folded objects report their framing too');
  });

  it('edits a definition, shows validation inline, saves to the playground and reverts', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await selectObject(page, 'crate');
    await page.type('#objSidebar .field[data-opath="objects[0].label"] input.text', 'Sea crate');
    const i = await page.eval<number>(`${W}.state.work.objects.findIndex((o) => o.id === 'crate')`);
    assert.equal(i, 0);
    assert.equal(await page.eval(`document.getElementById('objDirtyChip').hidden`), false);
    await page.type(`#objSidebar .field[data-opath="objects[0].size.h"] input`, '-1');
    await page.waitFor(`document.querySelector('#objSidebar .field[data-opath="objects[0].size.h"]').classList.contains('has-error')`, 'inline error');
    assert.match(await page.text('#objSaveBtn'), /1 error/);
    await page.type(`#objSidebar .field[data-opath="objects[0].size.h"] input`, '1.2');
    await page.click('#objSaveBtn');
    await page.waitFor(`document.getElementById('objDirtyChip').hidden`, 'saved');
    const overlay = JSON.parse(fs.readFileSync(overlayFile(), 'utf8'));
    assert.deepEqual(overlay.objects.map((o: any) => o.id), ['crate']);
    assert.equal(overlay.objects[0].label, 'Sea crate');
    assert.equal(overlay.objects[0].size.h, 1.2);
    // revert
    await page.type('#objSidebar .field[data-opath="objects[0].label"] input.text', 'Oops');
    await page.click('#objRevertBtn');
    assert.equal(await page.eval(`${W}.state.work.objects[0].label`), 'Sea crate');
  });

  it('tweaks the generator and gives an epoch its own art', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await selectObject(page, 'barrel');
    const i = await page.eval<number>(`${W}.state.work.objects.findIndex((o) => o.id === 'barrel')`);
    await page.eval(`(() => { const s = document.getElementById('epochSelect'); s.value = 'fantasy'; s.dispatchEvent(new Event('change')); })()`);
    await page.click('#objPanel_look .seg-btn[data-tab="procedural"]');
    const sel = `#objSidebar .field[data-opath="objects[${i}].source.params.hoops"] input.num`;
    await page.type(sel, '4');
    assert.equal(await page.eval(`${W}.state.work.objects[${i}].source.params.hoops`), 4);
    const parts = await page.eval<number>(`${P}.objectBuild(${W}.state.work.objects[${i}], 'fantasy').build.parts.length`);
    assert.equal(parts, 5, 'barrel + 4 hoops');
    // the sci-fi epoch already has its own art (a fuel drum); stone age gets one now
    await page.eval(`(() => { const s = document.getElementById('epochSelect'); s.value = 'stone_age'; s.dispatchEvent(new Event('change')); })()`);
    await page.click('#objPanel_look .seg-btn', { text: 'Base art + epoch look' });
    assert.equal(await page.eval(`${W}.state.work.objects[${i}].epochs.stone_age.mode`), 'look');
    await page.click('#objPanel_look .seg-btn', { text: 'Own art for Stone age' });
    const v = await page.eval<any>(`${W}.state.work.objects[${i}].epochs.stone_age`);
    assert.equal(v.mode, 'swap');
    assert.equal(v.source.params.style, 'urn', 'the generator’s stone-age style is suggested');
    await page.click('#objRevertBtn');
  });

  it('creates an object for a catalogue key and deletes it', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#objNewBtn');
    await page.eval(`(() => { const m = document.getElementById('objNewMenu'); const [cat, key] = m.querySelectorAll('select');
      cat.value = 'townBuildings'; cat.dispatchEvent(new Event('change')); key.value = 'market_stall'; })()`);
    await page.click('#objNewMenu button', { text: 'Create for key' });
    await page.waitFor(`${W}.state.ui.selected === 'market_stall'`, 'new object');
    const def = await page.eval<any>(`${W}.state.work.objects.find((o) => o.id === 'market_stall')`);
    assert.deepEqual(def.links, [{ catalogue: 'townBuildings', key: 'market_stall', default: true }]);
    assert.equal(def.status, 'draft');
    assert.ok(await page.eval<boolean>(`!!document.querySelector('#objSidebar .field[data-opath$=".id"]')`), 'a new object’s id is editable');
    await page.eval('window.confirm = () => true');
    await page.click('#objSidebar button', { text: 'Delete' });
    assert.equal(await page.eval(`${W}.state.work.objects.some((o) => o.id === 'market_stall')`), false);
    await page.click('#objRevertBtn');
  });

  it('imports an image as the art for an epoch (background removed, saved, previewed)', async (t) => {
    if (!guard(t)) return;
    const { page, root } = env!;
    await selectObject(page, 'signpost');
    await page.eval(`(() => { const s = document.getElementById('epochSelect'); s.value = 'fantasy'; s.dispatchEvent(new Event('change')); })()`);
    await page.click('#objPanel_look .seg-btn[data-tab="import"]');
    await page.eval(`(() => {
      const bin = atob(${JSON.stringify(artPng())}); const arr = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
      const dt = new DataTransfer(); dt.items.add(new File([arr], 'signpost.png', { type: 'image/png' }));
      document.querySelector('#objSidebar .drop-zone').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    })()`);
    await page.waitFor(`!!document.getElementById('objImportPreview')`, 'processed preview');
    await page.click('#objImportUse');
    const i = await page.eval<number>(`${W}.state.work.objects.findIndex((o) => o.id === 'signpost')`);
    await page.waitFor(`${W}.state.work.objects[${i}].source.type === 'sprite'`, 'sprite source');
    const src = await page.eval<any>(`${W}.state.work.objects[${i}].source`);
    assert.match(src.sprite, /^WorldObjects\/signpost\/base__default__[0-9a-f]+$/);
    assert.equal(src.provenance.origin, 'import');
    assert.equal(src.provenance.file, 'signpost.png');
    assert.ok(fs.existsSync(path.join(root, 'data', 'playground', 'sprites', src.sprite + '.png')));
    await page.waitFor(`${P}.spriteReady(${JSON.stringify(src.sprite)})`, 'sprite loads in the preview');
    await frames(page, 3);
    assert.ok(await page.eval<boolean>(`${P}.debugState().drawables.some((d) => d.kind === 'wo' && d.def.id === 'signpost')`), 'the image stands on the stage');
    // clicking the art sets the anchor (the point that touches the floor) and the standee sinks onto it
    const footY = () => page.eval<number>(`${P}.debugState().drawables.find((d) => d.kind === 'wo' && d.def.id === 'signpost').o.y`);
    const y0 = await footY();
    await page.waitFor(`(() => { const im = document.getElementById('objArtImage'); return im && im.complete && im.naturalWidth > 0 && im.clientWidth > 0; })()`, 'art image shown');
    await page.eval(`(() => {
      const im = document.getElementById('objArtImage'); const r = im.getBoundingClientRect();
      const nw = im.naturalWidth, nh = im.naturalHeight, k = Math.min(r.width / nw, r.height / nh);
      const ox = (r.width - nw * k) / 2, oy = (r.height - nh * k) / 2;
      im.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + ox + nw * k * 0.5, clientY: r.top + oy + nh * k * 0.75 }));
    })()`);
    const anchor = await page.eval<number[]>(`${W}.state.work.objects[${i}].anchor`);
    assert.ok(Math.abs(anchor[0] - 0.5) < 0.02 && Math.abs(anchor[1] - 0.75) < 0.02, 'anchor ' + JSON.stringify(anchor));
    await frames(page, 3);
    assert.ok((await footY()) < y0 - 0.01, 'the standee sinks so the anchor touches the floor');
    await page.click('#objPanel_look button', { text: 'Reset' });
    assert.equal(await page.eval(`${W}.state.work.objects[${i}].anchor`), undefined);
    await page.click('#objSaveBtn');
    await page.waitFor(`document.getElementById('objDirtyChip').hidden`, 'saved');
  });

  it('generates art with Gemini (stubbed) and never stores the key', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const key = 'AIzaUITESTUITESTUITESTUITESTUITEST1234';
    await page.eval(`(() => {
      localStorage.setItem('stageStudio.gemini.key', ${JSON.stringify(key)});
      window.confirm = () => true;
      window.__aiCalls = [];
      const real = window.fetch.bind(window);
      window.fetch = async (url, init) => {
        if (String(url).startsWith('https://generativelanguage.googleapis.com')) {
          window.__aiCalls.push({ url: String(url), headers: init && init.headers, body: init && init.body ? JSON.parse(init.body) : null });
          return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: ${JSON.stringify(artPng())} } }] }, finishReason: 'STOP' }] }), { status: 200 });
        }
        return real(url, init);
      };
    })()`);
    await selectObject(page, 'harbor_bell');
    await page.eval(`(() => { const s = document.getElementById('epochSelect'); s.value = 'fantasy'; s.dispatchEvent(new Event('change')); })()`);
    await page.click('#objPanel_look .seg-btn[data-tab="ai"]');
    assert.match(await page.eval<string>(`document.getElementById('objAiPrompt').value`), /The Harbor/, 'the prompt carries the monument');
    await page.click('#objAiGenerate');
    await page.waitFor(`document.querySelectorAll('#objSidebar .candidate').length === 2`, 'two candidates');
    const calls = await page.eval<any[]>('window.__aiCalls');
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /:generateContent$/);
    assert.equal(calls[0].headers['x-goog-api-key'], key, 'the key goes to Google only');
    assert.equal(calls[0].body.contents[0].parts.length, 2, 'prompt + the mock-up reference image');
    await page.click('#objSidebar .candidate button[data-candidate="0"]');
    const i = await page.eval<number>(`${W}.state.work.objects.findIndex((o) => o.id === 'harbor_bell')`);
    await page.waitFor(`${W}.state.work.objects[${i}].source.type === 'sprite'`, 'AI art applied');
    const src = await page.eval<any>(`${W}.state.work.objects[${i}].source`);
    assert.equal(src.provenance.origin, 'ai');
    assert.ok(src.provenance.model);
    assert.match(src.provenance.prompt, /Harbor bell/);
    await page.click('#objSaveBtn');
    await page.waitFor(`document.getElementById('objDirtyChip').hidden`, 'saved');
    const saved = fs.readFileSync(overlayFile(), 'utf8');
    assert.ok(saved.includes('"origin": "ai"'));
    assert.ok(!saved.includes(key), 'the key is never written to data/');
  });

  it('places a world object in the foliage scene', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await selectObject(page, 'well');
    await page.click('#objPlaceBtn');
    assert.equal(await page.eval('document.body.classList.contains("mode-foliage")'), true);
    assert.equal(await page.eval(`${P}.debugState().placing`), 'wo:well');
    await page.eval(`(() => { const c = document.getElementById('stage-canvas'); const r = c.getBoundingClientRect();
      const x = r.left + r.width * 0.35, y = r.top + r.height * 0.78;
      c.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
      c.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y, button: 0, bubbles: true })); })()`);
    await page.waitFor(`window.__stageStudio.state.ui.props.some((p) => p.defId === 'wo:well')`, 'placed');
    await frames(page, 4);
    assert.ok(await page.eval<boolean>(`${P}.debugState().drawables.some((d) => d.prop && d.prop.defId === 'wo:well')`), 'drawn in the scene');
    assert.match(await page.text('#propsBar'), /Well/);
    await page.click('#modeObjects');
    await page.waitFor(`document.body.classList.contains('mode-objects')`, 'back to objects');
  });

  it('shows coverage of the catalogue', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#objLibTabs .seg-btn[data-view="coverage"]');
    await page.waitFor(`document.querySelectorAll('#objList .cov-row').length > 50`, 'coverage rows');
    assert.match(await page.text('#objList .muted'), /placed catalogue keys have a world object/);
    assert.ok(await page.eval<boolean>(`[...document.querySelectorAll('#objList .cov-row')].some((r) => r.textContent.includes('overlay:fence'))`));
    await page.click('#objLibTabs .seg-btn[data-view="library"]');
  });

  it('raised no page errors', async (t) => {
    if (!guard(t)) return;
    assert.deepEqual(env!.page.errors, []);
  });
});
