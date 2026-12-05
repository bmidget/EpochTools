import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { createNarrativeSimServer } from '../../packages/narrative-sim/src/server.ts';
import { Browser, findChrome, type Page } from '../helpers/cdp.ts';

/**
 * End-to-end UI tests: a real headless Chrome drives the Narrative Sim page against a temporary
 * copy of data/, clicking through the same controls a designer uses and checking what lands on
 * disk. Skipped (not failed) when no Chrome / Chromium is installed; set CHROME_PATH to point at one.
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

const pgFile = (name: string) => path.join(env!.root, 'data', 'playground', 'scenarios', name);
const readJson = (p: string): any => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
async function until<T>(fn: () => T, what: string, timeoutMs = 10000): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v as NonNullable<T>;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error('Timed out waiting for ' + what);
}
/** JS expression: the input inside the inspector field whose label contains `label`. */
const field = (label: string, within = '#inspector') =>
  `[...document.querySelectorAll(${JSON.stringify(within + ' .field')})].find((f) => f.querySelector('label') && f.querySelector('label').textContent.includes(${JSON.stringify(label)})).querySelector('input, textarea, select')`;
async function setField(page: Page, expr: string, value: string, opts: { enter?: boolean } = {}) {
  await page.waitFor(`!!(${expr})`, expr);
  await page.eval(`(() => { const el = ${expr}; el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    ${opts.enter ? "el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));" : ''} })()`);
}
/** Clicks `inner` (optionally by text) inside the first `outer` element containing `outerText`. */
async function clickWithin(page: Page, outer: string, outerText: string, inner: string, innerText?: string) {
  const expr = `(() => { const o = [...document.querySelectorAll(${JSON.stringify(outer)})].find((e) => e.textContent.includes(${JSON.stringify(outerText)}));
    if (!o) return null; return [...o.querySelectorAll(${JSON.stringify(inner)})].find((e) => ${innerText === undefined ? 'true' : `e.textContent.includes(${JSON.stringify(innerText)})`}) || null; })()`;
  await page.waitFor(`!!${expr}`, `${inner} in ${outer} "${outerText}"`);
  await page.eval(`${expr}.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
}
const tab = (page: Page, label: string) => page.click('#viewTabs .tab', { text: label });
/**
 * Runs an action that changes data on disk, then waits for the page's automatic reload to finish
 * (or, if the file watcher does not fire, for the in-page refresh) so the next step never races it.
 */
async function changeData(page: Page, action: () => Promise<void>) {
  await page.eval('window.__preReload = true');
  await action();
  try { await page.waitFor(`!window.__preReload`, 'auto-reload', 4000); } catch { /* no reload: refreshed in place */ }
  await page.waitFor(`window.__narrativeReady === true && !state.busy`, 'app ready after data change');
}
function guard(t: TestContext): boolean {
  if (env) return true;
  t.skip(SKIP);
  return false;
}

describe('Narrative Sim UI (headless Chrome)', () => {
  before(async () => {
    const exe = findChrome();
    if (!exe) return;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-ui-'));
    fs.cpSync(path.join(process.cwd(), 'data'), path.join(root, 'data'), { recursive: true });
    const server = createNarrativeSimServer(root);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const browser = await Browser.launch(exe);
    const page = await browser.newPage();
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
  });
  after(async () => { if (env) await env.close(); });

  it('starts on a page with three ways in and five views', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.waitFor(`document.querySelectorAll('.home-card').length === 3`, 'home cards');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#viewTabs .tab')].map((x) => x.textContent)`), ['Start', 'Situation', 'Play a seed', 'Audit', 'Map']);
    assert.match(await page.text('.home-card h3'), /Follow one thing/);
  });

  it('plays a seed: starting item, interact, advance (with change highlights) and undo', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await tab(page, 'Play a seed');
    await page.click('.setup .tok.item', { text: 'Wind Bellows' });
    await page.waitFor(`state.carry.has('clear_sand')`, 'starting item picked');
    await page.click('.setup button', { text: 'Roll' });
    await page.waitFor(`!!document.querySelector('#sec-board')`, 'world board');
    await clickWithin(page, 'details.xcard', 'Buried Sandstone Monolith', 'summary button', 'Interact');
    await page.waitFor(`document.querySelector('details[data-key="visit:0"] summary').textContent.includes('1/1 actions')`, 'interaction logged');
    await page.click('.bar .play button', { text: 'Advance' });
    await page.waitFor(`document.querySelector('.step-ep.now').textContent.includes('Age of Aether')`, 'advanced to E2');
    assert.ok(await page.eval(`document.querySelector('details[data-key="town:town_oasis_camp"]').classList.contains('changed')`), 'Kaelen’s town flagged as changed');
    assert.match(await page.text('details[data-key="town:town_oasis_camp"] .delta'), /Kaelen has a new line/);
    await page.click('.bar .play button[title="Undo last step"]');
    await page.waitFor(`document.querySelector('.step-ep.now').textContent.includes('Dawn of Obsidian')`, 'undone');
  });

  it('inspects a token from another thing’s card and follows links back and forth', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.click('details[data-key="mon:desert_boulder"] summary .tok.item');
    await page.waitFor(`document.querySelector('#inspector.open .insp-title') && document.querySelector('#inspector .insp-title').textContent.includes('Wind Bellows')`, 'item inspector');
    assert.equal(await page.eval(`document.querySelector('details[data-key="mon:desert_boulder"]').open`), false, 'clicking a token does not toggle the card');
    await page.click('#inspector .insp-body .tok.place');
    await page.waitFor(`!document.querySelector('#inspector .insp-title').textContent.includes('Wind Bellows')`, 'navigated');
    await page.click('#inspector button[title="Back"]');
    await page.waitFor(`document.querySelector('#inspector .insp-title').textContent.includes('Wind Bellows')`, 'back');
  });

  it('edits a dialogue line, previews, saves to the Playground only, and reverts', async (t) => {
    if (!guard(t)) return;
    const { page, root } = env!;
    const masterTowns = fs.readFileSync(path.join(root, 'data', 'master', 'BaseCampaign', 'towns.json'), 'utf8');
    await page.eval(`inspect('person:npc_dune_tinker')`);
    await clickWithin(page, '#inspector .entry', 'tinker_hist_mill', 'button', 'Edit');
    await setField(page, field('none of these are set'), 'tinker_grateful', { enter: true });
    await page.waitFor(`${field('none of these are set')}.closest('.field').textContent.includes('tinker_grateful')`, 'chip added');
    await page.click('#inspector button[data-preview]');
    await page.waitFor(`!!document.querySelector('#inspector .impact')`, 'impact preview');
    await changeData(page, () => page.click('#inspector button[data-save]'));
    const saved = await until(() => readJson(pgFile('towns.json'))?.towns.find((x: any) => x.id === 'town_oasis_camp'), 'town override on disk');
    assert.equal(saved.origin, 'playground');
    assert.deepEqual(saved.npcs[0].dialogue.tier1Personal.find((e: any) => e.id === 'tinker_hist_mill').forbiddenFlags, ['tinker_grateful']);
    assert.ok(readJson(pgFile('towns.json')).towns.some((x: any) => x.id === 'pg_town_test_alley'), 'other Playground towns kept');
    assert.equal(fs.readFileSync(path.join(root, 'data', 'master', 'BaseCampaign', 'towns.json'), 'utf8'), masterTowns, 'Master untouched');
    // The page reloads on the data change and comes back on the same inspector, now showing the override.
    await page.waitFor(`!!document.querySelector('#inspector .insp-body .note') && document.querySelector('#inspector .insp-body').textContent.includes('Playground edits')`, 'override note after reload');
    await changeData(page, () => clickWithin(page, '#inspector .insp-body .note', 'Playground edits', 'button', 'Revert'));
    await until(() => !readJson(pgFile('towns.json')).towns.some((x: any) => x.id === 'town_oasis_camp'), 'override removed');
    await page.waitFor(`!!document.querySelector('#inspector .insp-title') && !document.querySelector('#inspector .insp-body').textContent.includes('Playground edits')`, 'reverted in UI');
  });

  it('edits monument weights with live odds, saves without copying builder scenarios, and reverts', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.eval(`inspect('place:desert_boulder')`);
    await page.click('#inspector .insp-title button', { text: 'Edit' });
    const before = await page.eval<string[]>(`[...document.querySelectorAll('#inspector [data-odds]')].map((x) => x.textContent)`);
    await setField(page, `document.querySelector('#inspector .entry').querySelector('input[type=number]')`, '400');
    const afterOdds = await page.eval<string[]>(`[...document.querySelectorAll('#inspector [data-odds]')].map((x) => x.textContent)`);
    assert.notDeepEqual(afterOdds, before, 'odds update while typing');
    await changeData(page, () => page.click('#inspector button[data-save]'));
    const rec = await until(() => readJson(pgFile('monuments.json'))?.interactables.find((x: any) => x.id === 'desert_boulder'), 'monument override on disk');
    assert.equal(rec.scenarios[0].weight, 400);
    const builderIds = readJson(pgFile('scenarios.json')).scenarios.map((s: any) => s.id);
    assert.ok(rec.scenarios.every((s: any) => !builderIds.includes(s.id)), 'Scenario Builder scenarios not copied');
    await page.waitFor(`!!document.querySelector('#inspector .insp-body .note') && document.querySelector('#inspector .insp-body').textContent.includes('Playground edits')`, 'override note');
    await changeData(page, () => clickWithin(page, '#inspector .insp-body .note', 'Playground edits', 'button', 'Revert'));
    await until(() => !readJson(pgFile('monuments.json')).interactables.some((x: any) => x.id === 'desert_boulder'), 'monument override removed');
  });

  it('creates a new quest (Save disabled until valid), then deletes it', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.waitFor(`!!document.querySelector('#sec-quests')`, 'quests section');
    await page.click('#sec-quests button', { text: 'New quest' });
    await page.waitFor(`!!document.querySelector('#inspector button[data-save]')`, 'quest editor');
    assert.equal(await page.eval(`document.querySelector('#inspector button[data-save]').disabled`), true, 'no completing flag yet');
    await setField(page, field('Title'), 'Sandbox Errand');
    await setField(page, field('Done when this flag is set'), 'found_nomad_cache');
    await page.waitFor(`!document.querySelector('#inspector button[data-save]').disabled`, 'Save enabled');
    await changeData(page, () => page.click('#inspector button[data-save]'));
    const quest = await until(() => readJson(pgFile('quests.json'))?.quests.find((q: any) => q.id === 'pg_quest_1'), 'quest on disk');
    assert.equal(quest.title, 'Sandbox Errand');
    assert.equal(quest.steps[0].rewardType, 'UtilityCard');
    assert.ok(quest.steps[0].rewardId, 'reward points at a real card');
    await page.waitFor(`!!document.querySelector('#inspector .insp-body .note') && document.querySelector('#inspector .insp-body').textContent.includes('Playground-only quest')`, 'quest inspector after reload');
    await changeData(page, () => clickWithin(page, '#inspector .insp-body .note', 'Playground-only', 'button', 'Delete'));
    await until(() => readJson(pgFile('quests.json')).quests.length === 0, 'quest deleted');
  });

  it('sets up a situation and applies a one-step-away piece', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.key('Escape');
    await tab(page, 'Situation');
    await page.click('.setup button', { text: 'Reset' });
    await page.waitFor(`[...document.querySelectorAll('.sit-card')].some((c) => c.textContent.includes('Sylva'))`, 'people cards');
    await clickWithin(page, '.sit-card', 'Sylva', '.away button', 'make true');
    await page.waitFor(`[...document.querySelectorAll('.setup .chips .tok.memory')].some((x) => x.textContent.includes('sealed_echoing_hollow'))`, 'flag now true');
    await page.waitFor(`[...document.querySelectorAll('.sit-card')].find((c) => c.textContent.includes('Sylva')).textContent.includes('sap stopped')`, 'Sylva says her personal line');
  });

  it('sequences one thing to the end, both directions', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await tab(page, 'Start');
    await page.click('.home-card .tok.people', { text: 'Kaelen' });
    await page.waitFor(`document.querySelector('#sequencer.open .seq-box.root') && document.querySelector('.seq-box.root').textContent.includes('Kaelen')`, 'sequencer');
    for (let i = 0; i < 10 && !(await page.eval(`document.querySelector('.seq-head [data-more]').disabled`)); i++) {
      await page.click('.seq-head [data-more]');
      await new Promise((r) => setTimeout(r, 120));
    }
    await page.waitFor(`document.querySelector('.seq-endbanner.show') && document.querySelector('.seq-head [data-more]').textContent.includes('End of sequence')`, 'end of sequence');
    assert.ok((await page.count('.seq-cap')) > 0, 'branch ends are capped');
    await page.click('.seq-head .seg button', { text: 'What leads here' });
    await new Promise((r) => setTimeout(r, 500));
    const xs = await page.eval<Array<[boolean, number]>>(`[...document.querySelectorAll('.seq-box')].map((b) => [b.classList.contains('root'), new DOMMatrix(getComputedStyle(b).transform).m41])`);
    const rootX = xs.find(([r]) => r)![1];
    assert.ok(xs.every(([, x]) => x <= rootX), 'root is right-most going backwards');
    await page.key('Escape');
    await page.waitFor(`!document.querySelector('#sequencer.open')`, 'sequencer closed');
  });

  it('focus chips: tap inspects, shift+tap does not remove, only × removes', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await tab(page, 'Play a seed');
    await page.waitFor(`!!document.querySelector('details[data-key="mon:desert_boulder"] summary .tok.item')`, 'board');
    await page.click('details[data-key="mon:desert_boulder"] summary .tok.item', { shift: true });
    await page.waitFor(`state.pins.includes('item:clear_sand') && !!document.querySelector('.focus-row .pin-chip')`, 'pinned');
    await page.click('.focus-row .pin-chip .tok');
    await page.click('.focus-row .pin-chip .tok', { shift: true });
    await page.waitFor(`document.querySelector('#inspector.open .insp-title').textContent.includes('Wind Bellows')`, 'chip opens inspector');
    assert.deepEqual(await page.eval(`state.pins`), ['item:clear_sand'], 'still pinned');
    await page.click('.focus-row .pin-x');
    await page.waitFor(`state.pins.length === 0 && !document.querySelector('.focus-row')`, 'removed by ×');
  });

  it('never draws a view with another view’s result when tabs change mid-render', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    // Make campaign data slow to arrive, then switch tabs while a render is still waiting for it.
    await page.eval(`(() => {
      window.__realFetch = window.fetch;
      window.fetch = (u, o) => String(u).includes('/api/narrative')
        ? new Promise((r) => setTimeout(r, 400)).then(() => window.__realFetch(u, o)) : window.__realFetch(u, o);
      state.narrative = {};
      setView('play'); setView('situation');
    })()`);
    await new Promise((r) => setTimeout(r, 1500));
    await page.eval('window.fetch = window.__realFetch');
    await page.waitFor(`document.querySelector('#viewTabs .tab.on').textContent === 'Situation' && document.querySelectorAll('.sit-card').length > 0`, 'situation view drawn');
    assert.equal(await page.count('#sec-board'), 0, 'no stale playthrough board in the Situation view');
    assert.deepEqual(page.errors, [], 'no errors from the overtaken render');
    await tab(page, 'Play a seed');
    await page.waitFor(`!!document.querySelector('#sec-board')`, 'back to play');
  });

  it('restores the view, pins and inspector after a reload, with no page errors throughout', async (t) => {
    if (!guard(t)) return;
    const { page } = env!;
    await page.eval(`togglePin('place:desert_boulder'); inspect('place:glacial_monolith')`);
    await page.goto(env!.base);
    await page.waitFor(`document.querySelector('#viewTabs .tab.on') && document.querySelector('#viewTabs .tab.on').textContent === 'Play a seed'`, 'view restored');
    await page.waitFor(`!!document.querySelector('#sec-board')`, 'playthrough re-run');
    assert.deepEqual(await page.eval(`state.pins`), ['place:desert_boulder']);
    await page.waitFor(`document.querySelector('#inspector.open .insp-title').textContent.includes('Glacial')`, 'inspector restored');
    assert.deepEqual(page.errors, [], 'no uncaught errors or console.error in the page');
  });
});
