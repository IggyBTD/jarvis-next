// The steps of a long job, opened: a line of icons with what was done and what came of it, each step to its input and output, a failed one said in
// words; the same on the desktop (both designs) and, in a sheet, on the phone, while it works and after. SHOTS=1 writes docs/ui-shots/steps/. Run
// alone: node --test --test-force-exit tests/browser/steps.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { ROOT } from '../../server/core/config.js';
import { registerTaskList } from '../../server/core/task-list.js';

const PORT = 5244, URL_ = `http://localhost:${PORT}`, OUT = path.join(ROOT, 'docs/ui-shots/steps'), shots = !!process.env.SHOTS;
let rig; let api; let vite; let browser;
before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(URL_); } }); registerTaskList(rig.router);
  rig.pc.result('find_files', () => ({ ok: true, data: { files: ['Physics/worksheet-3.pdf', 'Physics/worksheet-4.pdf'] } }));
  rig.pc.result('open_app', () => ({ ok: false, error: 'no program with that name' }));
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true })); if (shots) fs.mkdirSync(OUT, { recursive: true });
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const TEXT = ['Find the physics worksheets', 'Read the second one', 'Open it next to my notes', 'Set a reminder'];
const list = (n) => ({ name: 'set_tasks', arguments: { title: 'I will get your physics ready.', tasks: TEXT.map((text, i) => ({ text, status: i < n ? 'done' : i === n ? 'doing' : 'todo' })) } });
const think = { reasoning: 'The worksheets are in the school folder. '.repeat(4), chunk: 12, delayMs: 30 }, slow = { reasoning: 'What is left is the reminder. '.repeat(60), chunk: 6, delayMs: 60 };

for (const [name, file, scheme] of [['nodes-dark', 'index', 'dark'], ['nodes-light', 'index', 'light'], ['classic', 'classic', 'dark'], ['phone', 'mobile', 'dark']]) test(`${name}: the steps, opened, while it works and after`, async () => {
  const phone = file === 'mobile', ctx = await browser.newContext(phone ? { ...devices['iPhone 15'], colorScheme: scheme } : { viewport: { width: 1280, height: 900 }, colorScheme: scheme }), page = await ctx.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  if (phone) { await page.goto(`${URL_}/mobile.html#token=${api.uiToken}`); await page.waitForSelector('#m-app[data-state="online"]', { timeout: 15_000 }); } else {
    await page.addInitScript(([url, token, ui, theme]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.ui', ui); localStorage.setItem('jarvis.theme', theme); }, [api.wsUrl, api.uiToken, file === 'index' ? 'nodes' : 'classic', scheme]);
    await page.goto(`${URL_}/${file}.html`); await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15_000 }); await page.keyboard.press('Control+Shift+O');
  }
  const shot = async (what) => { if (shots) await page.screenshot({ path: path.join(OUT, `${name}-${what}.png`) }); };
  rig.model.script({ ...think, toolCalls: [list(0), { name: 'find_files', arguments: { name: 'worksheet physics electric fields and potential, the long one from Xander', type: 'pdf', path: 'Downloads' } }] }, { ...think, toolCalls: [list(1), { name: 'get_volume', arguments: {} }] }, { toolCalls: [list(2), { name: 'open_app', arguments: { app: 'notes' } }] }, { ...slow, toolCalls: [list(4)] }, { content: 'Worksheet 4 is the one for tomorrow. I could not open Notes.' });
  if (phone) { await page.fill('#m-input', 'find the physics worksheet pdf files on my computer'); await page.dispatchEvent('#m-send', 'click'); } else { await page.fill('#hud-chat-input', 'find the physics worksheet pdf files on my computer'); await page.keyboard.press('Enter'); }
  await page.waitForFunction(() => document.querySelectorAll('.steps.live .steps-list > li[data-state]').length === 3, null, { timeout: 20_000 }); assert.equal(await page.locator('.task-card').count(), 0, 'three actions: the list stays with the model');
  await page.click('.steps-head'); await page.waitForTimeout(450); await shot('live');
  if (phone) { // a sheet, and the very list goes on in it
    assert.equal(await page.locator('.m-sheet .steps-list').count(), 1); assert.equal(await page.locator('#m-log .steps-list').count(), 0);
  }
  await page.waitForFunction(() => !document.querySelector('.steps.live'), null, { timeout: 30_000 });
  const S = phone ? '.m-sheet .steps-list' : '.steps-list', at = (n) => page.locator(`${S} > li`).nth(n);
  const names = (await page.locator(`${S} > li .step-name`).allTextContents()).filter((t) => !/^Thought/.test(t)); assert.equal(names.length, 3); assert.match(names[0], /^Looked for "worksheet physics/); assert.equal(await at(2).locator('.step-flag').textContent(), 'failed');
  assert.deepEqual(await page.locator(`${S} > li[data-state] .step-mark [data-icon]`).evaluateAll((l) => l.map((x) => x.dataset.icon)), ['search', 'sound', 'apps']);
  await at(0).locator('.step-line').click(); await page.waitForTimeout(250);
  assert.deepEqual(await at(0).locator('.step-args dt').allTextContents(), ['Name', 'Type', 'Path']); assert.deepEqual(await at(0).locator('.step-part').allTextContents(), ['Input', 'Output']); assert.match(await at(0).locator('.step-detail').textContent(), /^Files.*worksheet-3\.pdf\n.*worksheet-4\.pdf$/s); assert.match(await at(0).locator('.step-facts').textContent(), /^on PC/);
  await at(2).scrollIntoViewIfNeeded(); await shot('open');
  // nothing hangs over an edge, every row can be hit, the line between two icons touches neither
  const g = await page.evaluate((s) => { const l = document.querySelector(s), b = l.getBoundingClientRect(); return { wide: [...l.querySelectorAll('*')].filter((n) => n.checkVisibility() && n.getBoundingClientRect().right > b.right + 1 && !n.closest('pre')).map((n) => n.className), low: Math.min(...[...l.querySelectorAll('.step-line')].map((n) => n.getBoundingClientRect().height)) }; }, S); assert.deepEqual(g.wide, []); assert.ok(g.low >= (phone ? 44 : 40), `${g.low}`);
  if (phone) { await page.click('.m-sheet [aria-label="Close"]'); await page.waitForSelector('.m-sheet', { state: 'detached' }); assert.equal(await page.locator('#m-log .steps-list > li[data-state]').count(), 3, 'back under its row'); await page.click('.steps-head'); await page.waitForSelector('.m-sheet .steps-list'); }
  else { await page.locator('.step-line').first().focus(); await page.keyboard.press('Enter'); assert.equal(await at(0).locator('.step').evaluate((d) => d.open), false, 'with the keyboard too'); }
  assert.deepEqual(errors, []); await ctx.close();
});
