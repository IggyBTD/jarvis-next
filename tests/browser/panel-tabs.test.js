// The panel works like a web browser: a plus with a page to pick from, tabs that close, move and come back, and what each tab shows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { tmpDir, rmDir, waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { createProjectFiles } from '../../server/core/project-files.js';
import { createTerminals } from '../../server/core/terminals.js';

const VITE_PORT = 5187, SHOTS = process.env.SHOTS_DIR;
let rig, api, vite, browser, page, dir;
const errors = [], typed = [];
before(async () => {
  dir = tmpDir('panel'); fs.mkdirSync(path.join(dir, 'src', 'core'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Hello project\n'); fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'const answer = 42;\n'); fs.writeFileSync(path.join(dir, '.env'), 'K=1');
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  rig.model.native.installed.add('ternary-bonsai-2.5-27b-text'); rig.model.native.vision.add('ternary-bonsai-2.5-27b'); rig.model.native.loaded.clear(); rig.model.native.loaded.set('ternary-bonsai-2.5-27b', 98304);
  const files = createProjectFiles({ dataDir: rig.cfg.dataDir });
  const changes = { added: 9120, removed: 2300, total: 3, files: [{ path: 'src/app.js', status: 'M', added: 9000, removed: 2300 }, { path: 'src/core/new.js', status: 'A', fresh: true, added: 120, removed: 0 }, { path: 'old.txt', status: 'D', added: 0, removed: 0 }] };
  const project = { changes: async () => changes, diff: async (p) => ({ path: p, diff: `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1,3 +1,3 @@ function go()\n const a = 1;\n-const answer = 41;\n+const answer = 42;\n done();\n` }), list: async (p) => files.list(dir, p), file: async (p) => files.read(dir, p) };
  const terminal = { open: (m, size, { onLine, signal }) => new Promise((done) => { onLine({ id: 'b'.repeat(16), shell: 'powershell' }); onLine({ data: 'PS C:\\project> ' }); terminal.out = onLine; terminal.end = () => { onLine({ exit: 0 }); done(); }; signal.addEventListener('abort', () => { terminal.closed = (terminal.closed ?? 0) + 1; done(); }, { once: true }); }), send: async (m, id, what, body) => { if (what === 'input') { typed.push(body.data); terminal.out({ data: body.data === '\r' ? '\r\nhello from the shell\r\nPS C:\\project> ' : body.data }); } } };
  rig.terminal = terminal;
  api = await startApi(rig, { project, terminals: createTerminals({ terminal, audit: rig.audit, target: () => rig.target.get() }) });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [api.wsUrl, api.uiToken]);
  await page.goto(`http://localhost:${VITE_PORT}/index.html`);
  await page.waitForSelector('#target-switch:not([hidden])');
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); if (dir) rmDir(dir); });
const ids = () => page.locator('#ws-tabs .ws-tab').evaluateAll((l) => l.map((t) => t.dataset.id));
const front = () => page.getAttribute('#ws-tabs .ws-tab[aria-selected="true"]', 'data-id');
const shot = (n) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${n}.png`) }) : null);

test('the plus opens one clear page with everything to pick from; a pick takes its place', async () => {
  assert.deepEqual(await ids(), ['overview']);
  await page.click('#ws-add');
  assert.deepEqual([await ids(), await front()], [['overview', 'new'], 'new']);
  await waitFor(async () => /\+9,120\s*−2,300/.test(await page.textContent('[data-open="changes"]')));
  assert.deepEqual(await page.locator('.nt-row .nt-name').allTextContents(), ['Changes', 'Browser', 'Files', 'Terminal', 'Background tasks', 'Overview', 'System', 'Server']);
  await shot('new-tab');
  await page.click('#ws-add'); assert.deepEqual(await ids(), ['overview', 'new'], 'one empty page is enough');
  await page.keyboard.press('ArrowDown'); assert.equal(await page.evaluate(() => document.activeElement.dataset.open), 'browser');
  await page.click('[data-open="changes"]');
  assert.deepEqual([await ids(), await front()], [['overview', 'changes'], 'changes']);
});

test('changes: the files with their counts, a click shows the lines', async () => {
  await waitFor(async () => (await page.locator('.pt .chg').count()) === 3);
  assert.match(await page.textContent('.pt-title'), /3 files changed/);
  await page.click('.pt .chg >> nth=0');
  await page.waitForSelector('.pd-row[data-t="add"]');
  assert.deepEqual(await page.locator('.pd-row').evaluateAll((r) => r.map((x) => [x.dataset.t, x.children[0].textContent, x.children[2].textContent])), [['ctx', '1', 'const a = 1;'], ['del', '2', 'const answer = 41;'], ['add', '2', 'const answer = 42;'], ['ctx', '3', 'done();']]);
  await shot('changes');
});

test('files: the tree of the project folder; a folder opens, a file shows, a secret one does not', async () => {
  await page.keyboard.press('Control+Shift+F');
  await page.waitForSelector('.ft-row');
  assert.deepEqual(await page.locator('.ft-row').allTextContents(), ['src', '.env', 'README.md']);
  await page.click('.ft-row >> text=src'); await page.waitForSelector('.ft-row >> text=app.js');
  await shot('files');
  await page.click('.ft-row >> text=app.js');
  await waitFor(async () => /const answer = 42/.test(await page.textContent('.ft-view')));
  await page.click('.ft-view .icon-btn'); await page.click('.ft-row >> text=.env');
  await waitFor(async () => /password or key/.test(await page.textContent('.ft-view')));
  await page.click('.ft-view .icon-btn');
});

test('terminal: typing reaches the shell and its answer shows; two can be open; closing the tab ends the shell, "exit" closes the tab', async () => {
  await page.click('#ws-add'); await page.click('[data-open="terminal"]');
  await waitFor(async () => /PS C:\\project>/.test(await page.textContent('.tm .xterm-rows')));
  assert.match(await page.textContent('.ws-tab[aria-selected="true"]'), /PowerShell/);
  await page.keyboard.type('echo hi'); await page.keyboard.press('Enter');
  await waitFor(async () => /hello from the shell/.test(await page.textContent('.tm .xterm-rows')));
  assert.equal(typed.join(''), 'echo hi\r', 'every key once and in order');
  await shot('terminal');
  await page.keyboard.press('Control+`');
  await waitFor(async () => (await ids()).filter((x) => x.startsWith('terminal')).length === 2);
  await waitFor(async () => (await page.locator('.ws-pane:not([hidden]) .xterm-rows').textContent()).includes('PS'));
  rig.terminal.end();
  await waitFor(async () => (await ids()).filter((x) => x.startsWith('terminal')).length === 1);
  const was = rig.terminal.closed ?? 0;
  await page.click('.ws-tab[data-id^="terminal"]', { button: 'middle' });
  await waitFor(() => rig.terminal.closed === was + 1);
});

test('browser and background tasks open as tabs; the overview gets its tasks back', async () => {
  await page.keyboard.press('Control+Shift+B');
  await page.waitForSelector('.bw-url:visible'); await shot('browser');
  await page.click('#ws-add'); await page.click('[data-open="tasks"]');
  await waitFor(async () => /Nothing running/.test(await page.textContent('.ws-pane:not([hidden])')));
  await page.click('.ws-tab[data-id="overview"] .t-label');
  assert.equal(await page.locator('[data-card="tasks"] #bg-list').count(), 1);
});

test('tabs: dragged to another place, closed onto the right neighbour, squeezed when there are many, and back after a reload', async () => {
  const order = await ids();
  const a = await page.locator('.ws-tab').first().boundingBox(), b = await page.locator('.ws-tab').nth(2).boundingBox();
  await page.mouse.move(a.x + 40, a.y + 16); await page.mouse.down(); await page.mouse.move(a.x + 80, a.y + 16, { steps: 4 }); await page.mouse.move(b.x + b.width - 10, b.y + 16, { steps: 14 }); await page.mouse.up();
  const now = await ids();
  assert.deepEqual(now, [order[1], order[2], order[0], ...order.slice(3)]);
  assert.equal(await front(), order[0]);
  await page.waitForTimeout(50);
  await page.click(`.ws-tab[data-id="${now[1]}"] .t-label`); assert.equal(await front(), now[1], 'a click after a drag still works');
  await page.click('.ws-tab[aria-selected="true"] .t-x');
  assert.equal(await front(), now[2], 'the tab on the right comes to the front');
  for (const id of ['system', 'server', 'files', 'changes']) await page.evaluate((x) => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: x } })), id);
  const fit = () => page.evaluate(() => { const s = document.getElementById('ws-tabs'), p = document.getElementById('ws-add').getBoundingClientRect(), h = document.getElementById('ws-head').getBoundingClientRect(); return { over: s.scrollWidth - s.clientWidth, plus: p.right <= h.right && p.width > 0 }; });
  assert.deepEqual(await fit(), { over: 0, plus: true });
  await shot('many');
  const open = await ids();
  await page.reload(); await page.waitForSelector('#target-switch:not([hidden])');
  await waitFor(async () => (await ids()).length === open.length);
  assert.deepEqual([await ids(), await front()], [open, 'changes']);
});

test('closing the last tab closes the panel; showing it again starts with the new tab', async () => {
  while ((await ids()).length) await page.click('.ws-tab[aria-selected="true"] .t-x');
  assert.equal(await page.isVisible('#workspace'), false);
  await page.click('#ws-toggle');
  assert.deepEqual(await ids(), ['new']);
});

test('vision is a toggle in the model menu, and nothing is left of the eye in the bar', async () => {
  await page.click('#model-chip');
  await page.waitForSelector('#dock-vision:visible');
  assert.equal(await page.getAttribute('#dock-vision', 'aria-checked'), 'true');
  assert.equal(await page.locator('.composer-bar > #dock-vision').count(), 0);
  await shot('vision');
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});
