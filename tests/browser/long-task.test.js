// A long job on the desktop (both designs) and the phone: one task card that ticks off, one run row for every step, no line that comes and goes
// between steps, and all of it back after a reload. Run alone: node --test --test-force-exit tests/browser/long-task.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { registerTaskList } from '../../server/core/task-list.js';

const VITE_PORT = 5188;
let rig; let api; let vite; let browser;
before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  registerTaskList(rig.router);
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

async function open(pg) {
  const phone = pg === 'mobile';
  const ctx = await browser.newContext(phone ? { ...devices['iPhone 15'] } : { viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  if (phone) await page.goto(`http://localhost:${VITE_PORT}/mobile.html#token=${api.uiToken}`);
  else {
    await page.addInitScript(([url, token, ui]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.ui', ui); }, [api.wsUrl, api.uiToken, pg === 'index' ? 'nodes' : 'classic']);
    await page.goto(`http://localhost:${VITE_PORT}/${pg}.html`);
  }
  await page.waitForSelector(phone ? '#m-app[data-state="online"]' : '#target-switch:not([hidden])', { timeout: 15000 });
  page.send = async (text) => {
    if (phone) { await page.fill('#m-input', text); await page.dispatchEvent('#m-send', 'click'); } else { await page.fill('#hud-chat-input', text); await page.keyboard.press('Enter'); }
  };
  return page;
}
const TEXT = ['Read the volume', 'Open notes', 'Write it up'];
const tasks = (done) => ({ name: 'set_tasks', arguments: { title: 'I will check two things.', tasks: TEXT.map((text, i) => ({ text, status: i < done ? 'done' : i === done ? 'doing' : 'todo' })) } });
const think = { reasoning: 'Now the next thing. '.repeat(4), chunk: 8, delayMs: 40 };
const statuses = (page) => page.locator('.task-list > li').evaluateAll((l) => l.map((x) => x.dataset.status));

for (const pg of ['index', 'classic', 'mobile']) {
  test(`${pg}: a task card and one run row, folded, with everything in it`, async () => {
    const page = await open(pg);
    rig.model.script({ ...think, toolCalls: [tasks(0), { name: 'get_volume', arguments: {} }] }, { ...think, toolCalls: [tasks(1), { name: 'open_app', arguments: { app: 'notes' } }] }, { ...think, toolCalls: [tasks(3)] }, { content: 'All good, notes is open.' });
    await page.send('check the volume and open the notes app');
    await page.waitForSelector('.task-card');
    assert.equal(await page.textContent('.task-title'), 'I will check two things.');
    // while it works: count what is on screen again and again; nothing may come and go beside the card and the row
    await page.waitForSelector('.steps.live .step', { state: 'attached' });
    assert.equal(await page.locator('.steps-box[open]').count(), 0, 'folded while it works');
    const seen = await page.evaluate(async () => {
      const out = new Set();
      const shown = (s) => [...document.querySelectorAll(s)].filter((n) => n.checkVisibility()).length;
      while (document.querySelector('.steps.live')) { out.add(`${shown('.task-card')} ${shown('.steps')} ${shown('.chat-line.pending, .m-think')}`); await new Promise((r) => setTimeout(r, 20)); }
      return [...out];
    });
    assert.deepEqual(seen, ['1 1 0'], 'one card, one row, no waiting line');
    await waitFor(async () => /notes is open/.test(await page.textContent('body')));
    assert.deepEqual(await statuses(page), ['done', 'done', 'done']);
    assert.equal(await page.locator('.task-card').count(), 1);
    const check = async () => {
      assert.match(await page.textContent('.steps-label'), /^Checked your computer and opened an app or page$/);
      await page.click('.steps-head');
      assert.deepEqual(await page.locator('.steps-list > li .step-name').allTextContents().then((t) => t.filter((x) => !/^Thought/.test(x))), ['Read volume', 'Opened notes']);
      await page.locator('.step-line').nth(1).click();
      await page.waitForSelector('.steps-list > li:nth-child(2) .step-args');
      assert.equal(await page.textContent('.steps-list > li:nth-child(2) .step-args'), 'Appnotes');
      assert.match(await page.textContent('.steps-list > li:nth-child(2) .step-facts'), /^on PC/);
    };
    await check();
    assert.match(await page.textContent('.steps-list > li:nth-child(2) .step-why summary'), /^Thought for \d+s$/, 'the thought belongs to the step it led to');
    // the request the model gets never holds the numbers kept for the app
    assert.ok(!JSON.stringify(rig.model.requests.at(-1).body.messages).includes('ttftMs'));
    if (pg === 'mobile') { await page.click('.m-sheet [aria-label="Close"]'); await page.waitForSelector('.m-sheet', { state: 'detached' }); }
    await page.reload();
    await page.waitForSelector('.task-card');
    assert.deepEqual(await statuses(page), ['done', 'done', 'done']);
    assert.equal(await page.locator('.live').count(), 0);
    await check();
    if (pg !== 'mobile') assert.match(await page.locator('#chat-output .chat-line.assistant .chat-meta').last().textContent(), /\d\d.*PC/, 'a reopened reply has its time');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

test('stopped halfway: the task being done stands still and is not called done', async () => {
  const page = await open('index');
  rig.model.script({ toolCalls: [tasks(0), { name: 'get_volume', arguments: {} }] }, { reasoning: 'hmm '.repeat(400), chunk: 4, delayMs: 60 });
  await page.keyboard.press('Control+Shift+O');
  await page.send('check the volume slowly');
  await page.waitForSelector('.steps.live .step', { state: 'attached' });
  await page.waitForTimeout(300);
  await page.click('#dock-stop');
  await page.waitForSelector('#dock-stop', { state: 'hidden' });
  assert.deepEqual(await statuses(page), ['doing', 'todo', 'todo']);
  assert.equal(await page.locator('.live').count(), 0);
  assert.equal(await page.locator('.task-mark').first().evaluate((m) => getComputedStyle(m).animationName), 'none');
  await page.context().close();
});

test('the loading icon has its own thread: it keeps its frames while the page is blocked, and rests when the turn is over', async () => {
  const page = await open('index');
  rig.model.script({ content: 'word '.repeat(300), chunk: 5, delayMs: 40 });
  await page.keyboard.press('Control+Shift+O');
  await page.send('a long story');
  await page.waitForSelector('#chat-output .chat-line.assistant:has-text("word")');
  const worker = page.workers().find((w) => /mesh-worker/.test(w.url()));
  assert.ok(worker, 'drawn by the worker');
  await worker.evaluate(() => { self.seen = []; const clear = OffscreenCanvasRenderingContext2D.prototype.clearRect; OffscreenCanvasRenderingContext2D.prototype.clearRect = function (...a) { self.seen.push(performance.now()); return clear.apply(this, a); }; });
  await page.waitForTimeout(200);
  await worker.evaluate(() => { self.seen.length = 0; });
  await page.evaluate(() => { const end = performance.now() + 1500; while (performance.now() < end); }); // nothing on the page can run now
  const frames = await worker.evaluate(() => self.seen.length);
  assert.ok(frames >= 60, `${frames} pictures while the page stood still for 1.5 s`);
  await page.click('#dock-stop');
  await page.waitForSelector('#dock-stop', { state: 'hidden' });
  await page.waitForTimeout(1400);
  await worker.evaluate(() => { self.seen.length = 0; });
  await page.waitForTimeout(400);
  assert.equal(await worker.evaluate(() => self.seen.length), 0, 'at rest it costs nothing');
  await page.context().close();
});
