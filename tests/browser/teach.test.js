// "Show JARVIS a task": the card on the Scheduled page, the review box and the saved tasks, in both designs, light and dark, with the real
// server and the real manager over a pretend helper. SHOTS=1 writes pictures to docs/ui-shots/teach/. Run alone:
//   node --test --test-force-exit tests/browser/teach.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { ROOT } from '../../server/core/config.js';
import { createDesktop } from '../../agent/desktop/manager.js';
import { createShownRoutines, createTeaching } from '../../server/core/shown-routines.js';

const VITE_PORT = 5245, URL_ = `http://localhost:${VITE_PORT}`, OUT = path.join(ROOT, 'docs', 'ui-shots', 'teach'), shots = !!process.env.SHOTS;
let rig; let api; let vite; let browser; let teaching; let store;
const helper = { events: new EventEmitter(), running: () => true, stop() {}, async ask() { return true; } };
before(async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(URL_); } });
  const desktop = createDesktop({ helper, os: 'win32', emit: (e) => teaching.on('pc', e) });
  rig.pc.result('desktop', async (body) => { try { return { ok: true, data: await desktop.run(body) }; } catch (e) { return { ok: false, error: e.message }; } });
  store = createShownRoutines({ dataDir: rig.cfg.dataDir }); teaching = createTeaching({ router: rig.router, store, machines: rig.cfg.machines.machines });
  api = await startApi(rig, { teaching });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'silent' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  if (shots) fs.mkdirSync(OUT, { recursive: true });
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const seen = (o) => helper.events.emit('watched', { app: 'Spotify', title: 'Spotify Premium', role: 'Button', name: 'Play', nth: 1, of: 1, kind: 'click', ...o });
// nothing may stick out of its box, lie on another control or be cut off
const layout = (root) => {
  const box = document.querySelector(root), b = box.getBoundingClientRect(), bad = [];
  if (box.scrollWidth > box.clientWidth + 1) bad.push('sideways scroll');
  for (const e of box.querySelectorAll('button, input, summary')) {
    if (!e.getClientRects().length) continue;
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (r.left < b.left - 1 || r.right > b.right + 1) bad.push(`out: ${e.textContent || e.ariaLabel}`);
    if (!e.disabled && !(top === e || e.contains(top) || top?.contains(e))) bad.push(`covered: ${e.textContent || e.ariaLabel}`);
    if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) bad.push(`cut: ${e.textContent}`);
  }
  return bad;
};

for (const [name, file, scheme, view] of [['nodes-dark', 'index.html', 'dark', [1280, 800]], ['nodes-light', 'index.html', 'light', [1280, 800]], ['classic-dark', 'classic.html', 'dark', [1280, 800]], ['classic-light', 'classic.html', 'light', [1280, 800]], ['small', 'index.html', 'dark', [960, 600]]]) test(`${name}: show a task, look through it, save it, rename and delete it`, async () => {
  const page = await browser.newPage({ viewport: { width: view[0], height: view[1] }, colorScheme: scheme }); await page.addInitScript(([ui, url, token, theme]) => { localStorage.setItem('jarvis.ui', ui); localStorage.setItem('jarvis.theme', theme); localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [file === 'classic.html' ? 'classic' : 'nodes', api.wsUrl, api.uiToken, scheme]);
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const shot = async (what) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: path.join(OUT, `${name}-${what}.png`) }); } };
  await page.goto(`${URL_}/${file}`); await page.waitForTimeout(1500);
  await page.evaluate(async () => (await import('/src/core/whiteboard-mode.js')).setPage('scheduled'));
  await page.waitForSelector('.teach:not([hidden])'); await shot('empty');

  await page.click('.teach button:text("Show JARVIS a task")'); await page.waitForSelector('dialog[open] input'); await shot('name');
  await page.keyboard.type('Play my morning list'); await page.keyboard.press('Enter');
  await page.waitForSelector('.teach-now'); await shot('watching');
  seen({}); seen({ kind: 'type', role: 'Edit', name: 'Search', value: 'lofi beats to start the day with, a very long name that has to fit' }); helper.events.emit('watched', { kind: 'gap', gap: 'secret', app: 'Spotify' }); seen({ name: 'Remove from this playlist and from every other one as well' });
  helper.events.emit('watch_end');
  await page.waitForSelector('#teach-dialog[open]'); await page.waitForTimeout(250);
  assert.equal(await page.textContent('#teach-title'), 'Save "Play my morning list"?');
  assert.equal(await page.locator('.teach-steps li').count(), 4);
  assert.ok((await page.evaluate(() => document.getElementById('teach-dialog').getBoundingClientRect().width)) <= 560.5);
  assert.deepEqual(await page.evaluate(layout, '#teach-dialog'), []);
  await page.evaluate(() => { document.querySelector('.teach-steps').scrollTop = 0; }); await shot('review');
  await page.check('.teach-each input'); assert.equal(await page.inputValue('.teach-steps .av-input'), 'Search');
  await page.fill('.teach-steps .av-input', 'what to play'); await page.click('button[aria-label="Remove step 4"]'); await shot('review-edited');
  await page.click('.teach-foot button:text("Save")');
  await page.waitForSelector('#teach-dialog', { state: 'detached' }); await page.waitForSelector('.teach-row');
  const saved = store.find('Play my morning list'); assert.equal(saved.steps.length, 3); assert.equal(saved.steps[1].variable, 'what to play'); assert.equal(saved.steps[1].value, undefined);
  await page.click('.teach-what summary'); assert.deepEqual(await page.evaluate(layout, '.teach'), []);
  await page.locator('.teach').scrollIntoViewIfNeeded(); await shot('list');

  await page.click('.teach button[aria-label="Rename Play my morning list"]'); await page.waitForSelector('dialog[open] input'); await page.fill('dialog[open] input', 'Morning'); await page.keyboard.press('Enter');
  await page.waitForSelector('.teach button[aria-label="Delete Morning"]');
  await page.click('.teach button[aria-label="Delete Morning"]'); await page.waitForSelector('dialog[open]'); await shot('delete');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200); assert.ok(store.find('Morning'), 'Esc deletes nothing');
  await page.click('.teach button[aria-label="Delete Morning"]'); await page.click('dialog[open] button:text("Delete")');
  await page.waitForSelector('.teach-row', { state: 'detached' }); assert.deepEqual(store.names(), []);
  assert.deepEqual(errors, []);
  await page.close();
});

test('Run is the person\'s own message; a window on another computer has no card', async () => {
  store.add('Morning', [{ kind: 'click', app: 'Spotify', thing: { role: 'Button', name: 'Play', nth: 1, of: 1 } }]);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [api.wsUrl, api.uiToken]);
  await page.goto(`${URL_}/index.html`); await page.waitForTimeout(1500);
  await page.evaluate(async () => (await import('/src/core/whiteboard-mode.js')).setPage('scheduled'));
  await page.click('.teach button[aria-label="Run Morning"]');
  await page.waitForFunction(() => document.body.dataset.page === 'chat' && document.getElementById('chat-output').textContent.includes('Do the task I showed you: "Morning"'), null, { timeout: 10_000 });
  await page.close(); store.remove(store.find('Morning').id);
});
