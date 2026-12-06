import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { createPuzzleCreatorServer } from '../../packages/puzzle-creator/src/server.ts';
import { Browser, findChrome, type Page } from '../helpers/cdp.ts';

/**
 * End-to-end UI tests: headless Chrome drives the Puzzle Builder against a temporary copy of data/.
 * Skipped (not failed) when no Chrome / Chromium is installed; set CHROME_PATH to one.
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
const B = 'window.PuzzleBuilder';
const ST = `${B}.state()`;

function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip(SKIP);
  return false;
}

/** Waits until the worker's checks and route discovery for the current edit have arrived. */
const discovered = (page: Page) => page.waitFor(`${B}.discovered()`, 'analysis and route discovery finished', 30000);
/** Waits until no move animation is running. */
const settled = (page: Page) => page.waitFor(`!${ST}.busy`, 'animation finished', 20000);
const zone = (page: Page) => page.eval<string>(`${ST}.state.zone`);
const tab = (page: Page, name: string) => page.click(`#tabs button[data-tab="${name}"]`);
const selectPuzzle = async (page: Page, id: string) => {
  await page.eval(`(() => { const s = document.getElementById('puzzleSelect'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change')); })()`);
  await page.waitFor(`${ST}.id === ${JSON.stringify(id)} && ${ST}.state`, `${id} loaded`);
  await discovered(page);
};
/** Mouse drag on the canvas between two page points. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.eval(`(() => {
    const c = document.getElementById('stageCanvas');
    const ev = (type, p, target) => (target || c).dispatchEvent(new MouseEvent(type, { clientX: p.x, clientY: p.y, bubbles: true }));
    const a = ${JSON.stringify(from)}, b = ${JSON.stringify(to)};
    ev('mousemove', a); ev('mousedown', a);
    for (let i = 1; i <= 6; i++) ev('mousemove', { x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 });
    ev('mouseup', b, window);
  })()`);
}
const canvasOrigin = (page: Page) => page.eval<{ x: number; y: number }>(`(() => { const r = document.getElementById('stageCanvas').getBoundingClientRect(); return { x: r.left, y: r.top }; })()`);

async function resetPage(page: Page): Promise<void> {
  await page.goto(env!.base);
  await page.eval('localStorage.clear()');
  await page.goto(env!.base);
  await page.waitFor(`${B} && ${ST}.state && document.querySelectorAll('#buildRoot .b-section').length > 0`, 'builder ready');
  await discovered(page);
}

describe('Puzzle Builder UI (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puzzle-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    fs.rmSync(path.join(root, 'data', 'playground', 'puzzles'), { recursive: true, force: true });
    const server = createPuzzleCreatorServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const browser = await Browser.launch(exe, { width: 1500, height: 1000 });
    const page = await browser.newPage({ width: 1500, height: 1000 });
    env = {
      root, base: `http://127.0.0.1:${addr.port}/`, browser, page,
      close: async () => {
        await browser.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        fs.rmSync(root, { recursive: true, force: true });
      },
    };
    await resetPage(page);
  });
  after(async () => { if (env) await env.close(); });

  it('opens on the Build panel: the steps, the pieces and the routes the solver found', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    assert.equal(await page.eval(`${ST}.id`), 'high_cliff_ascent');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#buildRoot .b-section')].map((s) => s.dataset.section)`),
      ['help', 'goal', 'areas', 'room', 'pieces', 'routes', 'where']);
    assert.equal(await page.count('#buildRoot .b-piece'), 5);
    assert.equal(await page.count('#buildRoot .b-route'), 4);
    assert.equal(await page.count('#buildRoot .b-route.new'), 0, 'every found route is declared');
    assert.match(await page.text('#buildRoot [data-action="sync-routes"]'), /up to date/);
    assert.ok((await page.count('#buildRoot .b-tile')) >= 10, 'the piece palette');
    const varied = await page.eval<number>(`(() => {
      const c = document.getElementById('stageCanvas'); const g = c.getContext('2d');
      const d = g.getImageData(0, 0, c.width, c.height).data; const seen = new Set();
      for (let i = 0; i < d.length; i += 4 * 97) seen.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4));
      return seen.size; })()`);
    assert.ok(varied > 30, `canvas shows a rendered scene (${varied} colour buckets)`);
    assert.equal(await page.text('#issueCount'), '2', 'only the two missing-climbing-item warnings');
    assert.deepEqual(page.errors, []);
  });

  it('plays the movement route by clicking the stage and the action buttons, with undo', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.eval(`(() => {
      const c = document.getElementById('stageCanvas'); const r = c.getBoundingClientRect(); const p = ${ST}.stage.worldToScreen(2.2, 0.6);
      const o = { clientX: r.left + p.x, clientY: r.top + p.y, bubbles: true };
      c.dispatchEvent(new MouseEvent('mousemove', o)); c.dispatchEvent(new MouseEvent('click', o)); })()`);
    await settled(page);
    assert.equal(await page.eval(`${ST}.state.states.boulder`), 'in_place');
    await page.click('.action-btn', { text: 'Hop up the boulder' });
    await settled(page);
    assert.equal(await zone(page), 'mid_ledge');
    await page.click('.action-btn', { text: 'Jump up to Cliff Top' });
    await settled(page);
    assert.equal(await zone(page), 'cliff_top');
    assert.match(await page.text('#banner'), /Goal reached in 3 steps/);
    await page.click('#undoBtn');
    assert.equal(await zone(page), 'mid_ledge');
    await page.click('#resetBtn');
    assert.equal(await page.eval(`${ST}.state.states.boulder`), 'loose');
  });

  it('item cards change what is possible', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    const blocked = () => page.eval<boolean>(`[...document.querySelectorAll('.action-btn')].find((b) => b.textContent.includes('Clear the sand')).classList.contains('blocked')`);
    assert.equal(await blocked(), true);
    await page.click('.item-card[data-key-tag="clear_sand"]');
    assert.equal(await blocked(), false);
    await page.click('.item-card[data-key-tag="clear_sand"]');
  });

  it('Test tab: ▶ Play route loads the loadout and plays the route on its own; unticking drops parts', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await tab(page, 'test');
    await page.click('#routeList .route[data-route="old_lift"] .route-foot button');
    await page.waitFor(`${ST}.reachedGoal`, 'lift route reaches the top', 20000);
    assert.deepEqual(await page.eval(`${ST}.loadout.keyTags`), ['wind_up_mechanism']);
    assert.deepEqual(await page.eval(`${ST}.kept`), ['old_lift']);
    await settled(page);
    for (const id of ['boulder_step', 'sand_stairs', 'vine_climb']) await page.click(`#routeList .route[data-route="${id}"] input[type=checkbox]`);
    await page.click(`#routeList .route[data-route="boulder_step"] input[type=checkbox]`);
    await page.click(`#routeList .route[data-route="vine_climb"] input[type=checkbox]`);
    assert.deepEqual(await page.eval(`Object.keys(${ST}.state.states).sort()`), ['old_lift', 'sand_stairs']);
    await discovered(page);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#analysisBox .note')].map((n) => n.textContent)`), ['clear_sand', 'wind_up_mechanism']);
  });

  it('3D plan and World tab: the baked kit, its production objects and site placement', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#modePlan');
    assert.equal(await page.eval(`!document.getElementById('planCanvas').hidden`), true);
    assert.equal(await page.eval(`${ST}.kit.issues.length`), 0);
    const hover = await page.eval<string>(`(() => {
      const c = document.getElementById('planCanvas'); const r = c.getBoundingClientRect();
      c.dispatchEvent(new MouseEvent('mousemove', { clientX: r.left + r.width / 2, clientY: r.top + r.height * 0.55, bubbles: true }));
      return document.getElementById('planHover').textContent; })()`);
    assert.match(hover, /cell -?\d+,\d+/);
    await tab(page, 'world');
    assert.match(await page.text('#worldBox .verdict'), /Lays out cleanly/);
    assert.match(await page.text('#worldBox'), /lift/);
    await page.click('#modePlay');
    assert.equal(await page.eval(`document.getElementById('planCanvas').hidden`), true);
  });

  it('production list: every prefab, who uses it, editable status', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#productionBtn');
    await page.waitFor(`document.querySelectorAll('#productionBody tr[data-prefab]').length > 10`, 'production list loaded');
    assert.match(await page.text('#productionBody tr[data-prefab="boulder"]'), /high_cliff_ascent/);
    await page.eval(`(() => { const s = document.querySelector('#productionBody tr[data-prefab="boulder"] select'); s.value = 'in_progress'; })()`);
    await page.click('#productionBody tr[data-prefab="boulder"] button');
    await page.waitFor(`${ST}.prefabs.prefabs.find((x) => x.id === 'boulder').status === 'in_progress'`, 'status saved');
    await page.click('#productionClose');
  });

  it('world tab: rolls routes for a seed and checks a site', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await tab(page, 'world');
    await page.eval(`(() => { const s = document.getElementById('hostSelect'); s.value = 'windgap_crossing'; s.dispatchEvent(new Event('change')); })()`);
    await page.type('#seedInput', 'LOOP_7');
    await page.click('#rollBtn');
    assert.match(await page.text('#planBox .verdict'), /Can go in Windgap Crossing/);
    assert.match(await page.text('#planBox'), /Add a tallCliff/);
    await page.eval(`(() => { const s = document.getElementById('hostSelect'); s.value = 'sample_cottage'; s.dispatchEvent(new Event('change')); })()`);
    assert.match(await page.text('#planBox'), /headroom/);
    await page.eval(`(() => { const s = document.getElementById('hostSelect'); s.value = 'sunlit_glade'; s.dispatchEvent(new Event('change')); })()`);
    assert.match(await page.text('#planBox .verdict'), /Cannot go in/);
  });

  it('JSON edits re-validate, survive a reload as a draft and save to the playground only', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await resetPage(page);
    await tab(page, 'json');
    await page.type('#jsonEditor', '{ "id": "high_cliff_ascent", ');
    await page.waitFor(`document.getElementById('jsonStatus').textContent.includes('JSON error')`, 'JSON error shown');
    const edited = await page.eval<string>(`(() => {
      const p = JSON.parse(JSON.stringify(${ST}.puzzle));
      p.name = 'The Higher Cliff';
      p.pieces.find((x) => x.id === 'old_lift').item = 'clear_sand';
      return JSON.stringify(p, null, 2); })()`);
    await page.type('#jsonEditor', edited);
    await page.waitFor(`${ST}.puzzle.name === 'The Higher Cliff'`, 'edit applied');
    assert.deepEqual(await page.eval(`${ST}.puzzle.actions.find((a) => a.id === 'old_lift_power').needs.keyTags`), ['clear_sand'], 'pieces recompiled');
    await discovered(page);
    assert.ok(await page.eval(`${ST}.validation.issues.some((i) => i.code === 'SOLUTION_FAILS')`), 'the declared lift route needs a different item now');
    await page.goto(env!.base);
    await page.waitFor(`${B} && ${ST}.puzzle && ${ST}.puzzle.name === 'The Higher Cliff'`, 'draft restored after reload');
    await discovered(page);
    await tab(page, 'build');
    await page.click('#buildRoot [data-action="sync-routes"]');
    await discovered(page);
    assert.equal(await page.eval(`${ST}.validation.valid`), true, 'routes synced with what the solver finds');
    const master = path.join(env!.root, 'data', 'master', 'BaseCampaign', 'puzzles.json');
    const before = fs.readFileSync(master, 'utf8');
    await page.click('#saveBtn');
    await page.waitFor(`document.getElementById('originChip').textContent === 'Playground'`, 'saved');
    const pg = JSON.parse(fs.readFileSync(path.join(env!.root, 'data', 'playground', 'puzzles', 'puzzles.json'), 'utf8'));
    assert.equal(pg.puzzles[0].name, 'The Higher Cliff');
    assert.equal(fs.readFileSync(master, 'utf8'), before, 'master untouched');
    await page.click('#revertBtn');
    await page.waitFor(`${B} && ${ST}.puzzle && ${ST}.puzzle.name === 'The High Cliff' && document.getElementById('originChip').textContent === 'Master'`, 'reverted to master', 20000);
  });

  it('push-block room: arrow keys step, clicks walk, crates slide one cell, plates open the gate', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await selectPuzzle(page, 'crate_courtyard');
    assert.equal(await page.eval(`${ST}.stage.view()`), 'grid');
    await page.eval(`document.getElementById('stageCanvas').focus()`);
    await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))`);
    await settled(page);
    assert.equal(await page.eval(`${ST}.state.cell`), '2,4');
    await page.eval(`(() => { const c = document.getElementById('stageCanvas'); const r = c.getBoundingClientRect();
      const p = ${ST}.stage.cellToScreen(5, 3); const o = { clientX: r.left + p.x, clientY: r.top + p.y, bubbles: true };
      c.dispatchEvent(new MouseEvent('mousemove', o)); c.dispatchEvent(new MouseEvent('click', o)); })()`);
    await page.waitFor(`${ST}.state.cell === '5,3' && !${ST}.busy`, 'walked to 5,3', 20000);
    await page.click('#resetBtn');
    for (const id of ['@walk:E', '@walk:N', '@push:crate_b:N']) assert.equal(await page.eval(`${B}.doMoveById(${JSON.stringify(id)})`), true, id);
    assert.equal(await page.eval(`${ST}.state.states.crate_b`), '4,1', 'one cell per push');
    await tab(page, 'test');
    await page.click('#routeList .route[data-route="weigh_plates"] .route-foot button');
    await page.waitFor(`${ST}.reachedGoal`, 'plates route reaches the vault', 30000);
    assert.equal(await page.eval(`${ST}.state.states.plate_w + ',' + ${ST}.state.states.plate_e`), 'pressed,pressed');
    await settled(page);
    assert.deepEqual(page.errors, []);
  });

  it('light-beam room: laser → shield → switch, laser → mirror → shield → switch, laser → shield → mirror → laser', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await selectPuzzle(page, 'sunbeam_sanctum');
    assert.equal(await page.count('#buildRoot .b-route'), 3);
    await page.click('.item-card[data-key-tag="hit_distant_switch"]');
    const run = async (seq: string[]) => {
      await page.click('#resetBtn');
      for (const id of seq) assert.equal(await page.eval(`${B}.doMoveById(${JSON.stringify(id)})`), true, id);
      return page.eval<Record<string, string>>(`${ST}.state.states`);
    };
    const a = await run(['@walk:N', '@walk:N', '@walk:W', '@shield:/']);
    assert.equal(a['north_crystal'], 'lit');
    const b = await run(['@walk:E', '@walk:E', '@walk:N', '@rotate:turning_mirror', '@walk:S', '@shield:/']);
    assert.equal(b['west_crystal'], 'lit');
    const c = await run(['@walk:N', '@walk:N', '@walk:N', '@walk:W', '@walk:W', '@walk:W', '@walk:N', '@rotate:wall_mirror', '@walk:S', '@walk:S', '@walk:E', '@shield:/']);
    assert.equal(c['sun_lens'], 'broken');
    assert.equal(c['sanctum_door'], 'open');
    await page.click('.item-card[data-key-tag="hit_distant_switch"]');
    assert.deepEqual(page.errors, []);
  });

  it('builds a new puzzle from a template with the Build panel: pieces, areas, room painting, routes, save', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('#newBtn');
    await page.click('.tpl[data-template="locked_door"]');
    await page.type('#newName', 'Garden Gate');
    await page.click('#newCreate');
    await page.waitFor(`${ST}.id === 'garden_gate'`, 'created');
    await page.waitFor(`${B}.discovered() && ${ST}.puzzle.solutions.length === 2`, 'routes found and adopted', 30000);
    assert.deepEqual(await page.eval(`${ST}.puzzle.solutions.map((s) => s.name).sort()`), ['High Switch', 'Lever']);
    // Add a piece from the palette: climbable vines over the wall.
    await page.click('#buildRoot .b-tile[data-piece-type="climb"]');
    assert.ok(await page.eval(`${ST}.puzzle.pieces.some((p) => p.type === 'climb' && p.from === 'outside' && p.to === 'inside')`));
    await discovered(page);
    assert.equal(await page.count('#buildRoot .b-route.new'), 1, 'the vines are a new way in');
    await page.click('#buildRoot [data-action="sync-routes"]');
    await page.waitFor(`${ST}.puzzle.solutions.length === 3`, 'three routes');
    // Rename an area: every reference follows.
    await page.eval(`(() => { const i = document.querySelector('#buildRoot .b-card[data-zone="inside"] [data-field="zoneId"]'); i.value = 'courtyard'; i.dispatchEvent(new Event('change')); })()`);
    await page.waitFor(`${ST}.puzzle.goal.zone === 'courtyard'`, 'goal follows');
    assert.ok(await page.eval(`${ST}.puzzle.pieces.every((p) => p.to !== 'inside')`));
    // Make the outside a room and paint a pit on the stage.
    await page.eval(`document.querySelector('#buildRoot .b-card[data-zone="outside"] input[type=checkbox]').click()`);
    await page.waitFor(`!!${ST}.puzzle.grid && ${ST}.puzzle.grid.zone === 'outside'`, 'room added');
    await page.click('#buildRoot [data-tool="pit"]');
    await page.click('#modeArrange');
    await page.click('#viewRoom');
    const o = await canvasOrigin(page);
    const cell = await page.eval<{ x: number; y: number }>(`${ST}.stage.cellToScreen(1, 1)`);
    await drag(page, { x: o.x + cell.x, y: o.y + cell.y }, { x: o.x + cell.x + 1, y: o.y + cell.y });
    await page.waitFor(`${ST}.puzzle.grid.map[1].charAt(1) === '~'`, 'pit painted on the stage');
    await page.click('#modePlay');
    await discovered(page);
    await page.click('#saveBtn');
    await page.waitFor(`document.getElementById('originChip').textContent === 'Playground'`, 'saved');
    const pg = JSON.parse(fs.readFileSync(path.join(env!.root, 'data', 'playground', 'puzzles', 'puzzles.json'), 'utf8'));
    const saved = pg.puzzles.find((p: { id: string }) => p.id === 'garden_gate');
    assert.equal(saved.pieces.length, 4);
    assert.ok(saved.actions.some((a: { source?: string }) => a.source === 'lever'), 'saved with the compiled rules for Unity');
    assert.deepEqual(page.errors, []);
  });

  it('arrange mode: drag an area up a level and a piece along the stage', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await selectPuzzle(page, 'high_cliff_ascent');
    await page.click('#modeArrange');
    assert.equal(await page.eval(`${ST}.stage.view()`), 'side');
    const o = await canvasOrigin(page);
    const handles = await page.eval<Array<Record<string, any>>>(`${ST}.stage.arrangeHandles()`);
    const knob = handles.find((h) => h['kind'] === 'zoneElev' && h['id'] === 'mid_ledge')!;
    const scale = await page.eval<number>(`${ST}.stage.worldToScreen(1, 0).x - ${ST}.stage.worldToScreen(0, 0).x`);
    await drag(page, { x: o.x + knob['cx'], y: o.y + knob['cy'] }, { x: o.x + knob['cx'], y: o.y + knob['cy'] + 1.2 * scale });
    await page.waitFor(`${ST}.puzzle.zones.find((z) => z.id === 'mid_ledge').elevation === 1`, 'ledge lowered one level');
    const lift = handles.find((h) => h['kind'] === 'piece' && h['id'] === 'old_lift')!;
    await drag(page, { x: o.x + lift['cx'], y: o.y + lift['cy'] }, { x: o.x + lift['cx'] - 2 * scale, y: o.y + lift['cy'] });
    await page.waitFor(`Math.abs(${ST}.puzzle.pieces.find((p) => p.id === 'old_lift').x - 2.2) < 0.15`, 'lift moved two units left');
    assert.ok(await page.eval(`document.querySelector('#buildRoot .b-card.selected[data-piece="old_lift"]') !== null`), 'selection shows in Build');
    assert.equal(await page.eval(`${ST}.puzzle.elements.find((e) => e.id === 'old_lift').layout.x`), 2.2, 'compiled layout follows');
    await page.click('#modePlay');
    await discovered(page);
    assert.deepEqual(page.errors, []);
  });

  it('Advanced shows the generated rules read-only and keeps hand-written ones', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await tab(page, 'advanced');
    await page.eval(`document.querySelector('.f-section[data-section=actions]').open = true`);
    assert.ok((await page.count('#formRoot .f-card.generated')) >= 10);
    await page.click('.f-section[data-section=actions] .f-btn.add');
    await page.waitFor(`${ST}.puzzle.actions.some((a) => a.id === 'action_1' && !a.source)`, 'hand-written action added');
    assert.equal(await page.count('#formRoot .f-card:not(.generated)[data-path^="actions"]'), 1);
    assert.deepEqual(page.errors, []);
  });
});
