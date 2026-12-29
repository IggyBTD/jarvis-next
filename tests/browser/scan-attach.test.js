// A scanned PDF dropped into the chat box (desktop, server mode): the server reads it (shared/ocr.js) while the card says so, it can be
// removed, a message does not go out half read, and what it says reaches the model with the line about the scan. Run alone:
//   node --test --test-force-exit tests/browser/scan-attach.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { ROOT } from '../../server/core/config.js';
import { scanPdf } from '../scan-pdf.js';
import { rmDir, tmpDir } from '../helpers.js';

const VITE_PORT = 5243, URL_ = `http://localhost:${VITE_PORT}`;
let rig; let api; let cache; let vite; let browser; let page; const errors = [];

before(async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(URL_); } }); api = await startApi(rig);
  cache = tmpDir('vite'); // its own, so that another dev server on the same node_modules cannot swap the packed packages under it
  vite = await createServer({ cacheDir: cache, optimizeDeps: { include: ['pdfjs-dist'] }, configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false, fs: { allow: [ROOT, fs.realpathSync(path.join(ROOT, 'node_modules'))] } }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [api.wsUrl, api.uiToken]);
  await page.goto(`${URL_}/index.html`);
  await page.waitForSelector('#target-switch[data-link="on"]', { timeout: 15_000 });
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); if (cache) rmDir(cache); });

const attach = async (name, lines) => page.setInputFiles('#attach-input', { name, mimeType: 'application/pdf', buffer: await scanPdf(createCanvas, lines) });
const card = () => page.locator('#attach-row .file-card');

test('it is read by the server, waits for it, and goes out with the line about the scan', async () => {
  let release; const held = new Promise((r) => { release = r; });
  await page.route('**/api/scan', async (route) => { await held; await route.continue(); });
  await attach('sheet.pdf', ['Osmosis moves water', 'Answer every question.']);
  await page.waitForSelector('#attach-row .scanning');
  assert.equal(await page.textContent('#attach-row .scanning'), 'Reading the scan...');
  const before = rig.model.requests.length;
  await page.fill('#hud-chat-input', 'What is this about?'); await page.press('#hud-chat-input', 'Enter');
  await page.waitForFunction(() => document.getElementById('chat-output').textContent.includes('Still reading the scan in sheet.pdf'));
  assert.equal(await page.inputValue('#hud-chat-input'), 'What is this about?', 'the text stays');
  assert.equal(rig.model.requests.length, before, 'nothing went out');
  release();
  await card().waitFor({ timeout: 30_000 }); await page.unroute('**/api/scan');
  await page.press('#hud-chat-input', 'Enter');
  await page.waitForFunction(() => !document.querySelector('#attach-row .file-card'));
  const until = Date.now() + 15_000;
  while (rig.model.requests.length === before && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  const sent = JSON.stringify(rig.model.requests.slice(before));
  assert.match(sent, /attached-file name=\\"sheet\.pdf\\"/); assert.match(sent, /Read from a scan \(page 1\)/); assert.match(sent, /Osmosis/);
});

test('removing the card stops the reading', async () => {
  let aborted = false;
  page.on('requestfailed', (r) => { if (r.url().endsWith('/api/scan')) aborted = true; });
  await page.route('**/api/scan', () => {}); // never answered: only removing it ends the wait
  await attach('other.pdf', ['Diffusion spreads gases']);
  await page.click('#attach-row .scanning');
  await page.waitForFunction(() => !document.querySelector('#attach-row .attach-chip'));
  const until = Date.now() + 5000;
  while (!aborted && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  assert.ok(aborted); await page.unroute('**/api/scan');
});

test('a failure says why in one sentence; without the server the message is as before', async () => {
  await attach('blank.pdf', []);
  await page.waitForSelector('#attach-row .error', { timeout: 30_000 });
  assert.match(await page.textContent('#attach-row .error'), /^Not attached: blank\.pdf: the PDF has no text/);
  const alone = await browser.newPage(); await alone.goto(`${URL_}/index.html`); await alone.waitForSelector('#attach-input', { state: 'attached' }); await alone.waitForTimeout(800);
  await alone.setInputFiles('#attach-input', { name: 'local.pdf', mimeType: 'application/pdf', buffer: await scanPdf(createCanvas, ['Echo']) });
  await alone.waitForSelector('#attach-row .error');
  assert.equal(await alone.textContent('#attach-row .error'), 'Not attached: local.pdf: no selectable text (a scanned PDF needs OCR)');
  await alone.close(); assert.deepEqual(errors, []);
});
