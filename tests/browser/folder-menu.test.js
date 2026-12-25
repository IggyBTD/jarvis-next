// The menu of the folder button under the message box and its chooser, against the whole server (createServerApp) with fake agents and a
// fake model. SHOTS_DIR=<folder> writes pictures. UI_PAGE=index.html for the nodes design.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { startFakeAgent } from '../mocks/fake-agent.js';
import { startFakeModel } from '../mocks/fake-model.js';
import { testConfig, tmpDir, rmDir, request, waitFor } from '../helpers.js';
import { createServerApp } from '../../server/index.js';
import { generateTokens, loadTokens } from '../../server/core/auth.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5192, SHOTS = process.env.SHOTS_DIR, PAGE = process.env.UI_PAGE ?? 'classic.html';
let t, dir, model, pc, mac, app, vite, browser, page, url, token;
const errors = [], at = (...p) => path.join(dir, ...p);
before(async () => {
  dir = tmpDir('folder-menu');
  for (const d of ['main/.git', 'main/src', 'other/inner', 'third', '.hidden']) fs.mkdirSync(at(d), { recursive: true });
  fs.writeFileSync(at('main', '.git', 'HEAD'), 'ref: refs/heads/dev\n');
  fs.writeFileSync(at('main', '.git', 'config'), '[remote "origin"]\n\turl = https://me:ghp_TOKEN@github.com/owner/repo.git\n');
  fs.writeFileSync(at('other', 'notes.txt'), 'from the other folder');
  model = await startFakeModel();
  t = testConfig((f) => { f['models.json'].baseUrl = model.url; f['machines.json'].machines.mac.host = '127.0.0.1'; f['schedules.json'].jobs.digest.enabled = false; f['digest.json'].gmail = false; f['digest.json'].calendar = false; f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); });
  fs.writeFileSync(path.join(t.dataDir, 'project.json'), JSON.stringify({ folder: at('main') }));
  generateTokens(t.cfg);
  const tokens = loadTokens(t.cfg);
  token = tokens.ui[0];
  pc = await startFakeAgent({ token: tokens.machines.pc[0], machine: 'pc' });
  mac = await startFakeAgent({ token: tokens.machines.mac[0], machine: 'mac' });
  t.cfg.machines.machines.pc.agentPort = pc.port;
  t.cfg.machines.machines.mac.agentPort = mac.port;
  app = await createServerApp({ cfg: t.cfg, log: () => {}, protect: [] }); // the temporary folders are under AppData, which is protected
  const addr = await app.start({ port: 0, host: '127.0.0.1' });
  url = `http://127.0.0.1:${addr.port}`;
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', permissions: ['clipboard-read', 'clipboard-write'] });
  page = await context.newPage(); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => { errors.push(`a browser box: ${d.message()}`); d.dismiss(); });
  await page.addInitScript(([ws, tok]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url: ws, token: tok })); window.__opened = []; window.open = (...a) => { window.__opened.push(a); return null; }; }, [`ws://127.0.0.1:${addr.port}/ws`, token]);
  await page.goto(`http://localhost:${VITE_PORT}/${PAGE}`);
  await page.waitForSelector('#bar-folder .val:text("main")');
});
after(async () => { await browser?.close(); await vite?.close(); await app?.stop(); await pc?.close(); await mac?.close(); await model?.close(); t?.cleanup(); if (dir) rmDir(dir); });

const shot = (n) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${n}.png`) }) : null);
const menu = '#app-menu:not([hidden])';
const open = async () => { await page.click('#bar-folder'); await page.waitForSelector(menu); };
const pick = async (name) => { await open(); await page.click(`${menu} button:text-is("${name}")`); };
const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.textContent);
const rows = () => page.locator('.fd-row').allTextContents();
const saved = () => JSON.parse(fs.readFileSync(path.join(t.dataDir, 'project.json'), 'utf8'));
const api = (p, o = {}) => request(`${url}/api/${p}`, { method: o.body ? 'POST' : 'GET', ...o, headers: { authorization: `Bearer ${token}`, ...o.headers } });
const toast = (re) => waitFor(async () => re.test(await page.textContent('#toast')));

test('the button opens the menu above itself: these entries, these groups, menu roles', async () => {
  await open();
  assert.deepEqual(await page.locator(`${menu} > *`).evaluateAll((l) => l.map((e) => (e.getAttribute('role') === 'separator' ? '---' : e.textContent))),
    ['Show in Explorer', 'Open repository on GitHub', '---', 'Copy path', 'Change folder...', 'Add folder...', '---', 'Open in terminal pane']);
  assert.deepEqual(await page.locator(`${menu} button`).evaluateAll((l) => [...new Set(l.map((b) => `${b.getAttribute('role')} ${b.getAttribute('aria-disabled')}`))]), ['menuitem null']);
  assert.equal(await page.getAttribute('#app-menu', 'role'), 'menu');
  assert.equal(await page.getAttribute('#bar-folder', 'aria-haspopup'), 'menu');
  assert.equal(await page.getAttribute('#bar-folder', 'aria-expanded'), 'true');
  await shot('menu');
  await page.keyboard.press('Escape');
});

test('it stays above the button and inside the window at every zoom and size', async () => {
  for (const [zoom, width, height] of [[0.8, 1440, 900], [1, 960, 640], [1.3, 2560, 1440], [1.3, 1280, 800], [2, 1280, 800]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((z) => { document.documentElement.style.zoom = String(z); }, zoom);
    if (!(await page.isVisible('#bar-folder'))) continue; // very narrow: the composer drops the folder and branch
    await open();
    await page.waitForTimeout(250);
    const [m, b] = [await page.locator('#app-menu').boundingBox(), await page.locator('#bar-folder').boundingBox()];
    const where = `zoom ${zoom} at ${width}x${height}: menu ${JSON.stringify(m)} button ${JSON.stringify(b)}`;
    assert.ok(m.x >= 0 && m.y >= 0 && m.x + m.width <= width && m.y + m.height <= height, where);
    assert.ok(m.y + m.height <= b.y + 1, where);
    assert.ok(Math.abs(m.x - b.x) < 2, where);
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.style.zoom = ''; });
});

test('keyboard: Enter opens, arrows walk and wrap, Escape and a second press close, the button gets the focus back', async () => {
  await page.focus('#bar-folder');
  await page.keyboard.press('Enter');
  await page.waitForSelector(menu);
  assert.equal(await focused(), 'Show in Explorer');
  await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'Open repository on GitHub');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'Open in terminal pane');
  await page.keyboard.press('Home'); assert.equal(await focused(), 'Show in Explorer');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#app-menu'), false);
  assert.equal(await focused(), 'bar-folder');
  assert.equal(await page.getAttribute('#bar-folder', 'aria-expanded'), 'false');
  await open(); await page.click('#bar-folder'); assert.equal(await page.isVisible('#app-menu'), false, 'a second press closes it');
  await open(); await page.mouse.click(700, 200); assert.equal(await page.isVisible('#app-menu'), false, 'a click outside closes it');
});

test('Show in Explorer asks this computer to open its own project folder, and it is written down', async () => {
  await pick('Show in Explorer');
  await waitFor(() => pc.calls.some((c) => c.name === 'project_reveal'));
  assert.deepEqual(pc.calls.at(-1), { name: 'project_reveal', args: {}, dryRun: false });
  assert.equal(mac.calls.some((c) => c.name === 'project_reveal'), false);
  await waitFor(() => app.audit.tail(20).some((e) => e.action === 'project_reveal' && e.source === 'user' && e.outcome === 'ok'));
});

test('GitHub opens the remote in the default browser without the token; Copy path copies and says so; the terminal tab opens', async () => {
  await pick('Open repository on GitHub');
  assert.deepEqual(await page.evaluate(() => window.__opened), [['https://github.com/owner/repo', '_blank', 'noopener']]);
  assert.doesNotMatch(JSON.stringify((await api('environment')).json), /ghp_TOKEN/);
  await pick('Copy path');
  await toast(/Path copied/);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), at('main'));
  await pick('Open in terminal pane');
  await page.waitForSelector('#ws-tabs .ws-tab[data-id^="terminal:"][aria-selected="true"]');
});

test('Change folder: a chooser in the app, up and into, clear errors, Cancel, Choose; without a remote GitHub is off and says why', async () => {
  await pick('Change folder...');
  await page.waitForSelector('#folder-dialog[open] .fd-row');
  assert.equal(await page.inputValue('#folder-dialog .fd-path input'), dir, 'starts beside the folder it is now');
  assert.deepEqual(await rows(), ['.hidden', 'main', 'other', 'third']);
  await page.click('.fd-row:has-text("other")');
  await waitFor(async () => (await rows()).join() === 'inner');
  assert.equal(await focused(), 'inner');
  await page.keyboard.press('Backspace');
  await waitFor(async () => (await rows()).length === 4);
  await page.fill('#folder-dialog .fd-path input', at('nope'));
  await page.keyboard.press('Enter');
  await waitFor(async () => /does not exist/.test(await page.textContent('.fd-say')));
  await page.click('#folder-dialog button:text-is("Choose")');
  assert.equal(await page.isVisible('#folder-dialog'), true);
  assert.equal(saved().folder, at('main'));
  await page.fill('#folder-dialog .fd-path input', t.dataDir);
  await page.keyboard.press('Enter');
  await waitFor(async () => /protected/.test(await page.textContent('.fd-say')));
  await page.click('#folder-dialog button:text-is("Cancel")');
  await waitFor(async () => await page.locator('#folder-dialog').count() === 0);
  assert.equal(await focused(), 'bar-folder');
  await pick('Change folder...');
  await page.waitForSelector('#folder-dialog[open] .fd-row');
  await page.keyboard.press('Escape');
  await waitFor(async () => await page.locator('#folder-dialog').count() === 0); // Escape closes it; the element goes with the close event, a moment later
  await pick('Change folder...');
  await page.click('.fd-row:has-text("third")');
  await waitFor(async () => (await page.inputValue('#folder-dialog .fd-path input')) === at('third'));
  await page.click('#folder-dialog button:text-is("Choose")');
  await page.waitForSelector('#bar-folder .val:text("third")');
  assert.equal(saved().folder, at('third'));

  await open();
  const gh = page.locator(`${menu} button:text-is("Open repository on GitHub")`);
  assert.equal(await gh.getAttribute('aria-disabled'), 'true');
  assert.equal(await gh.getAttribute('aria-description'), 'This folder is not a git repository.');
  await gh.hover();
  await page.waitForSelector('#app-tip.on');
  assert.equal(await page.textContent('#app-tip'), 'This folder is not a git repository.');
  await shot('menu-github-off');
  const before = await page.evaluate(() => window.__opened.length);
  await gh.click({ force: true });
  assert.deepEqual([await page.isVisible('#app-menu'), await page.evaluate(() => window.__opened.length)], [true, before]);
  await page.keyboard.press('Escape');
  await pick('Change folder...');
  await page.waitForSelector('.fd-list h3');
  assert.equal((await rows())[0], at('main'), 'the folder used before comes first');
  await shot('chooser-change');
  await page.click('.fd-row >> nth=0');
  await waitFor(async () => (await page.inputValue('#folder-dialog .fd-path input')) === at('main'));
  await page.click('#folder-dialog button:text-is("Choose")');
  await page.waitForSelector('#bar-folder .val:text("main")');
});

test('Add folder: a further root in the Files tab, told to the model, removable again', async () => {
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: 'files' } })));
  await page.waitForSelector('.ft-row:has-text("src")');
  assert.doesNotMatch((await api('prompt')).json.system, /made of these folders/);
  await pick('Add folder...');
  await page.fill('#folder-dialog .fd-path input', at('other'));
  await page.click('#folder-dialog button:text-is("Add folder")');
  await page.waitForSelector('.ft-row:has-text("other")');
  assert.deepEqual(saved().extras[at('main')], [at('other')]);
  await page.click('.ft-row:has-text("other")');
  await page.click('.ft-row:has-text("notes.txt")');
  await waitFor(async () => /from the other folder/.test(await page.textContent('.ft-view')));
  await page.click('.ft-view button[aria-label="Back to the files"]');
  assert.equal(await focused(), 'notes.txt');
  const { system } = (await api('prompt')).json;
  assert.ok(system.includes(`\`${at('main')}\`, \`${at('other')}\``), 'the model is told both folders');
  assert.equal((await api(`project/list?root=${encodeURIComponent(at('third'))}`)).status, 404, 'a folder nobody added is not a root');
  assert.equal((await api(`project/file?root=${encodeURIComponent(at('other'))}&path=${encodeURIComponent('../main/.git/config')}`)).status, 400);
  await pick('Add folder...');
  await page.waitForSelector('.fd-added li');
  await shot('chooser-add');
  await page.click(`.fd-added button[aria-label="Remove ${at('other').replace(/\\/g, '\\\\')}"]`);
  await page.waitForSelector('.fd-added', { state: 'hidden' });
  await page.click('#folder-dialog button:text-is("Cancel")');
  await waitFor(async () => (await page.locator('.ft-row:has-text("other")').count()) === 0);
  assert.deepEqual(saved().extras[at('main')], []);
});

test('the list and the choice need the owner: no token, or a call through a proxy, is refused', async () => {
  assert.equal((await request(`${url}/api/folders`, { method: 'POST', body: { path: dir } })).status, 401);
  for (const [p, body] of [['folders', { path: dir }], ['project', { folder: at('third') }], ['project', { add: at('third') }], ['project/reveal', {}]]) {
    assert.equal((await api(p, { body, headers: { 'x-forwarded-for': '100.64.0.9' } })).status, 403, p);
  }
  assert.equal(saved().folder, at('main'));
});

test('on the Mac the entry reads Show in Finder, and what belongs to the PC is off with a reason', async () => {
  await page.click('#target-switch button[data-target="mac"]');
  await page.waitForSelector('#bar-folder .val:text("ws")');
  await open();
  assert.deepEqual(await page.locator(`${menu} button`).evaluateAll((l) => l.map((b) => [b.textContent, b.getAttribute('aria-disabled')])),
    [['Show in Finder', null], ['Open repository on GitHub', 'true'], ['Copy path', null], ['Change folder...', 'true'], ['Add folder...', 'true'], ['Open in terminal pane', null]]);
  await page.click(`${menu} button:text-is("Show in Finder")`);
  await waitFor(() => mac.calls.some((c) => c.name === 'project_reveal'));
  await page.click('#target-switch button[data-target="pc"]');
  await page.waitForSelector('#bar-folder .val:text("main")');
  assert.deepEqual(errors, []);
});
