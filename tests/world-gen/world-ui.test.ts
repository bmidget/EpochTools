import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { createWorldGenServer } from '../../packages/world-gen/src/server.ts';
import { Browser, findChrome, type Page } from '../helpers/cdp.ts';

/**
 * End-to-end: the World Generator page (`npm run dev:world-gen`) in headless Chrome — generate, read the map, open a
 * town gate's assembly and its flat 2D town, edit a rule, audit; then ▶ What can I do now: the grey focus map with its
 * glowing markers, the sequencer sheet under the map (do it, fix a requirement, what leads here), the drawers, the 2D
 * town; the engine package and the play audit. Skipped when no Chrome / Chromium is installed.
 */

interface Env { root: string; browser: Browser; page: Page; close: () => Promise<void> }
let env: Env | null = null;
const WS = 'window.WG.state';
function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip('No Chrome / Chromium found (set CHROME_PATH to run the UI tests).');
  return false;
}
const colours = (id: string) => `(() => { const c = document.getElementById('${id}'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const s = new Set(); for (let i = 0; i < d.length; i += 4 * 53) s.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4)); return s.size; })()`;

describe('World Generator page (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    const server = createWorldGenServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const browser = await Browser.launch(exe, { width: 1700, height: 1050 });
    const page = await browser.newPage({ width: 1700, height: 1050 });
    env = { root, browser, page, close: async () => { await browser.close(); await new Promise<void>((r) => server.close(() => r())); fs.rmSync(root, { recursive: true, force: true }); } };
    const url = `http://127.0.0.1:${addr.port}/`;
    await page.goto(url);
    await page.eval('sessionStorage.clear(); localStorage.clear()');
    await page.goto(url);
    await page.waitFor(`window.WG && ${WS}.ready && ${WS}.world`, 'ready', 30000);
  });
  after(async () => { if (env) await env.close(); });

  it('generates a world and draws the map with the spec checks and the log', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.waitFor(`document.querySelectorAll('#worldChecks .wcheck').length > 5`, 'checks', 30000);
    assert.equal(await page.count('#worldChecks .wcheck.bad'), 0, 'all spec checks pass');
    assert.ok((await page.count('#worldLog .wlog')) > 20, 'the generation log');
    assert.ok((await page.eval<number>(colours('worldCanvas'))) > 20, 'the map is drawn');
    assert.ok((await page.count('#worldNpcs .wp-row')) > 3, 'the scattered NPCs are listed');
    await page.type('#worldSeed', 'UI_SEED_2', { change: true });
    await page.waitFor(`${WS}.world.seed === 'UI_SEED_2'`, 'reseeded', 30000);
  });

  it('opens a town gate: how the town was put together, drawn flat in 2D', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const town = await page.eval<any>(`${WS}.world.towns[1]`);
    await page.eval(`window.WG.select({ kind: 'town', id: '${town.id}' })`);
    await page.waitFor(`document.querySelectorAll('.assembly > li').length >= 8`, 'assembly');
    const text = await page.text('#worldPanel');
    assert.ok(text.includes(town.layoutId), 'the matched layout');
    assert.ok(text.includes('Optional buildings') && text.includes('NPC places') && text.includes('Mirror'));
    assert.ok((await page.count('.roll-table tr')) > 4, 'roll tables');
    assert.equal(await page.count('canvas.town-schematic'), 0, 'no separate schematic: the town view is the 2D town');
    await page.click('#townShowBtn');
    await page.waitFor(`!!document.getElementById('townCanvas') && ${WS}.townBoxes.length > 0`, '2D town', 20000);
    assert.equal(await page.eval<string>(`document.getElementById('townSelect').value`), town.id);
    const boxes = await page.eval<any[]>(`${WS}.townBoxes`);
    assert.equal(boxes.filter((b) => b.kind === 'building').length, town.resolved.buildings.length, 'only the buildings this world built');
    const npcs = await page.eval<any[]>(`${WS}.world.npcs.filter((n) => n.place.townGateId === '${town.id}')`);
    assert.equal(boxes.filter((b) => b.kind === 'npc').length, npcs.length, 'the NPCs scattered into this town stand in it');
    assert.ok((await page.eval<number>(colours('townCanvas'))) > 20, 'the town is drawn');
    // all options: the unrolled layout with what was left out
    await page.click('.world-toolbar .seg-btn[data-town-view="options"]');
    await page.waitFor(`${WS}.townBoxes.filter((b) => b.kind === 'building').length >= ${town.resolved.buildings.length}`, 'options');
    // click a building → its detail
    const b = boxes.find((x) => x.kind === 'building');
    await page.eval(`(() => { const c = document.getElementById('townCanvas'); const r = c.getBoundingClientRect(); const d = ${WS}.townDpr || 1; c.dispatchEvent(new MouseEvent('click', { clientX: r.left + ${(b.x0 + b.x1) / 2} / d, clientY: r.top + ${(b.y0 + b.y1) / 2 + 6} / d, bubbles: true })); })()`);
    await page.waitFor(`${WS}.sel && ${WS}.sel.kind === 'building'`, 'building selected');
    assert.ok((await page.text('#worldPanel')).includes('Rule'));
    await page.click('.world-toolbar .seg-btn[data-town-view="rolled"]');
    await page.click('#viewSwitch .seg-btn[data-view="map"]');
    await page.waitFor(`!!document.getElementById('worldCanvas')`, 'back to the map');
  });

  it('regenerates when a rule changes, and audits', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('.wl-tabs .seg-btn[data-tab="rules"]');
    await page.eval(`(() => { const r = [...document.querySelectorAll('.rule')].find((x) => x.textContent.includes('Zones per row')); const i = r.querySelector('input.text'); i.value = '2, 4, 2, 4, 2, 4, 2'; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.eval(`(() => { const r = [...document.querySelectorAll('.rule')].find((x) => x.textContent.startsWith('Rows')); const i = r.querySelector('input.num'); i.value = '7'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await page.waitFor(`${WS}.world.rows.length === 7`, '7 rows', 30000);
    assert.equal(await page.eval<string>(`${WS}.world.options.rulesSource`), 'editor (unsaved)');
    assert.equal(await page.eval('document.getElementById("worldSaveRules").disabled'), false);
    await page.click('.wl-tabs .seg-btn[data-tab="audit"]');
    await page.click('#worldAuditBtn');
    await page.waitFor(`${WS}.audit && ${WS}.audit.count > 0`, 'audit', 60000);
    assert.ok((await page.count('.audit-row')) > 8);
    // back to the saved rules
    await page.click('.wl-tabs .seg-btn[data-tab="rules"]');
    await page.eval(`[...document.querySelectorAll('.wl-body button')].find((b) => b.textContent === 'Revert').click()`);
    await page.waitFor(`${WS}.world.rows.length === 5`, 'reverted', 30000);
  });

  it('What can I do now: a grey map where only what you can do glows; a marker opens the sequencer under the map', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.type('#worldSeed', 'LOOP_1', { change: true });
    await page.waitFor(`${WS}.world.seed === 'LOOP_1'`, 'LOOP_1', 30000);
    await page.click('#modeSwitch .seg-btn[data-mode="play"]');
    await page.waitFor(`document.body.classList.contains('mode-play') && WG.mapBoxes().some((b) => b.kind === 'marker')`, 'markers');
    // focus: the rules, the inspector and the list are out of the way
    for (const id of ['worldLeft', 'worldPanel', 'worldBottom']) assert.equal(await page.eval(`getComputedStyle(document.getElementById('${id}')).display`), 'none', id + ' hidden');
    const markers = await page.eval<any[]>(`WG.mapBoxes().filter((b) => b.kind === 'marker')`);
    const available = await page.eval<number>(`WGPlay.evaluation.actions.filter((a) => a.status === 'available' && WGPlay.meaningful(a)).length`);
    assert.ok(markers.length > 3 && markers.length <= available, `${markers.length} markers for ${available} things to do`);
    const start = await page.eval<any>(`${WS}.world.towns.find((t) => t.role === 'start')`);
    const kaelen = await page.eval<any>(`${WS}.world.npcs.find((n) => n.npcId === 'npc_dune_tinker')`);
    const talkId = 'talk:' + kaelen.id;
    // click the start town's marker → the sequencer, rooted at "Visit the town"
    const m = markers.find((b) => b.id === 'town:' + start.id);
    assert.ok(m, 'the start town glows');
    await page.eval(`(() => { const c = document.getElementById('worldCanvas'); const r = c.getBoundingClientRect(); const d = WG.mapDpr(); c.dispatchEvent(new MouseEvent('click', { clientX: r.left + ${(m.x0 + m.x1) / 2} / d, clientY: r.top + ${(m.y0 + m.y1) / 2} / d, bubbles: true })); })()`);
    await page.waitFor(`WGSeq.isOpen() && document.querySelectorAll('#sequencer .seq-box').length > 3`, 'sequencer');
    assert.equal(await page.eval(`WGSeq.state.roots[WGSeq.state.idx]`), 'node:a:town:' + start.id);
    assert.ok(await page.eval(`document.body.classList.contains('seq-open') && document.getElementById('worldCanvas').getBoundingClientRect().height > 150`), 'the map stays in view above it');
    assert.ok(await page.eval(`[...document.querySelectorAll('#sequencer .seq-box')].some((b) => b.dataset.ref === 'a:${talkId}' && b.className.includes('s-one_away'))`), 'Kaelen is one step away');
    await page.click('#seqDo');
    await page.waitFor(`WGPlay.state.flags['visited:${start.townId}'] === true`, 'visited');
    await page.waitFor(`[...document.querySelectorAll('#sequencer .seq-box')].some((b) => b.dataset.ref === 'a:${talkId}' && b.className.includes('s-available'))`, 'Kaelen can be talked to now');
    assert.equal(await page.eval<boolean>('WGSeq.isOpen()'), true, 'the sequencer stays open');
    // follow Kaelen: the lines he can say, with what each still needs
    await page.eval(`WGPlay.openSequencer('node:a:${talkId}')`);
    await page.waitFor(`document.querySelectorAll('#sequencer .seq-box[data-ref^="line:"]').length >= 6`, 'lines');
    assert.match(await page.text('#seqFoot'), /Says now/);
    await page.click('#seqDo');
    await page.waitFor(`WGPlay.state.flags['talked_to_dune_tinker'] === true`, 'talked');
    const mill = `[...document.querySelectorAll('#sequencer .seq-box')].find((b) => b.dataset.ref === 'line:${talkId}/tinker_hist_mill')`;
    await page.eval(`${mill}.querySelector('button.mchip').click()`);
    await page.waitFor(`WGPlay.state.flags['cleared_oasis_mill_sand'] === true && ${mill}.className.includes('s-now')`, 'the better line is said now');
    // what leads here
    await page.click('#sequencer .seq-dir .seg-btn[data-dir="back"]');
    await page.waitFor(`WGSeq.state.dir === 'back' && document.querySelector('#sequencer .seq-canvas.back')`, 'backwards');
    await page.click('#sequencer .seq-dir .seg-btn[data-dir="next"]');
    // close: back to the whole map
    await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await page.waitFor(`!WGSeq.isOpen() && !document.body.classList.contains('seq-open')`, 'closed');
    // the drawers: the play state (flags by hand, undo) and the full list
    await page.click('#playStateBtn');
    await page.waitFor(`getComputedStyle(document.getElementById('worldLeft')).display !== 'none'`, 'state drawer');
    assert.ok((await page.text('#playTrueFlags')).includes('set by hand'));
    await page.eval(`document.querySelector('#worldLeft details.rule-group').open = true`);
    await page.eval(`document.querySelector('#worldLeft input[data-flag="bram_ally"]').click()`);
    await page.waitFor(`WGPlay.state.flags['bram_ally'] === true`, 'bram_ally');
    await page.click('#playUndoTop');
    await page.waitFor(`!WGPlay.state.flags['bram_ally']`, 'undone');
    await page.click('#playListBtn');
    await page.waitFor(`getComputedStyle(document.getElementById('worldBottom')).display !== 'none' && document.querySelectorAll('#playList .arow').length > 3`, 'list drawer');
    await page.click('#playFilter .seg-btn[data-filter="done"]');
    await page.waitFor(`[...document.querySelectorAll('#playList .arow')].every((r) => r.className.includes('st-row-done'))`, 'done filter');
    await page.click('#playFilter .seg-btn[data-filter="now"]');
    await page.click('#playListBtn');
    await page.click('#playStateBtn');
    // the 2D town in focus: a glowing NPC opens the sequencer at talking to them
    await page.eval(`window.WG.select({ kind: 'town', id: '${start.id}' }); window.WG.setView('town')`);
    await page.waitFor(`${WS}.townBoxes.some((b) => b.kind === 'npc' && b.id === '${kaelen.id}')`, 'Kaelen in town');
    const b = await page.eval<any>(`${WS}.townBoxes.find((b) => b.kind === 'npc' && b.id === '${kaelen.id}')`);
    await page.eval(`(() => { const c = document.getElementById('townCanvas'); const r = c.getBoundingClientRect(); const d = ${WS}.townDpr || 1; c.dispatchEvent(new MouseEvent('click', { clientX: r.left + ${(b.x0 + b.x1) / 2} / d, clientY: r.top + ${(b.y0 + b.y1) / 2} / d, bubbles: true })); })()`);
    await page.waitFor(`WGSeq.isOpen() && WGSeq.state.roots[WGSeq.state.idx] === 'node:a:${talkId}'`, 'sequencer from the town');
    await page.eval(`WGSeq.close(); window.WG.setView('map')`);
    // the play state survives a reload (hot reload)
    await page.goto(await page.eval<string>('location.href'));
    await page.waitFor(`window.WG && ${WS}.ready && window.WGPlay.state && WGPlay.state.flags['talked_to_dune_tinker'] === true`, 'kept after reload', 30000);
    await page.click('#modeSwitch .seg-btn[data-mode="generate"]');
  });

  it('exports the world package for the game, and audits play-throughs', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.waitFor(`!!document.getElementById('worldExportBtn')`, 'export button');
    const pkg = await page.eval<any>(`fetch('/api/world/package', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seed: ${WS}.world.seed }) }).then((r) => r.json())`);
    assert.equal(pkg.format, 'epoch.world');
    assert.ok((await page.text('#worldWalkthrough')).includes('Reach the Boss room'));
    await page.click('.wl-tabs .seg-btn[data-tab="audit"]');
    await page.eval(`(() => { const s = document.querySelector('.wl-body select'); s.value = '25'; s.dispatchEvent(new Event('change')); })()`);
    await page.eval(`document.getElementById('worldAuditPlay').click()`);
    await page.click('#worldAuditBtn');
    await page.waitFor(`!!document.getElementById('auditPlay')`, 'play audit', 90000);
    assert.match(await page.text('#auditPlay'), /Boss reached/);
  });

  it('ran without page errors', (t) => {
    if (!guard(t)) return;
    assert.deepEqual(env!.page.errors, []);
  });
});
