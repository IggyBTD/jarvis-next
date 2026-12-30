// From the review of 2026-12-29 (docs/decisions.md, RV).
// The iPhone app against a real server, as a paired phone (so a PIN is asked), with its socket in the test's hands: it can be made to
// go dead without closing, as a phone's does between Wi-Fi and cellular. Run alone:
//   node --test --test-force-exit tests/browser/rv-phone.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { LOCAL } from '../../server/core/devices.js';

const VITE_PORT = 5241;
const PIN = '246810';
let rig; let api; let vite; let browser; let page; let phoneToken;

// The wire: every socket the page opened. `dead` drops both directions without a word; `hold` keeps back what the server says.
const sockets = [];
let hold = () => false;
const held = [];
const wire = () => sockets.at(-1);
async function tapWire(p) {
  await p.routeWebSocket(/\/ws$/, (ws) => {
    const link = { dead: false, sent: [], client: ws };
    sockets.push(link);
    const server = ws.connectToServer();
    ws.onMessage((m) => { link.sent.push(String(m)); if (!link.dead) server.send(m); });
    server.onMessage((m) => { if (link.dead) return; if (hold(String(m))) held.push(() => ws.send(m)); else ws.send(m); });
  });
}
const online = () => page.waitForSelector('#m-app[data-state="online"]', { timeout: 15000 });
const reload = async () => { await page.goto('about:blank'); await page.goto(`http://localhost:${VITE_PORT}/mobile.html#token=${phoneToken}`); await online(); };
const link = (fn, arg) => page.evaluate(`import('/src/mobile/link.js').then((m) => (${fn})(m, ${JSON.stringify(arg ?? null)}))`);

before(async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  api = await startApi(rig);
  assert.ok(api.devices.setPin({ by: LOCAL, newPin: PIN }).ok);
  const { code } = api.devices.startPairing({ by: LOCAL, kind: 'phone' });
  phoneToken = api.devices.completePairing({ code, name: 'test phone', ip: '192.168.1.20' }).token;
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await browser.newContext({ ...devices['iPhone 15'] });
  page = await ctx.newPage();
  await tapWire(page);
  await reload();
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

// ---- an approval is only gone when the server says so -------------------------------------------------------------------------
const approveButton = () => page.locator('.m-appr-buttons .m-primary');
async function askT3(summary) {
  const answered = rig.gate.requestApproval({ action: 'run_command', args: { command: 'format d:' }, tier: 'T3', target: 'pc', source: 'agent', summary });
  await page.waitForSelector('.m-sheet.modal.open .m-appr-action');
  await page.waitForFunction(() => !document.querySelector('.m-appr-buttons .m-primary').disabled);
  return answered;
}
const sheetSays = (re) => page.waitForFunction((s) => new RegExp(s, 'i').test(document.querySelector('.m-sheet.modal.open .m-approval')?.textContent ?? ''), re, { timeout: 12000 });
const sheetGone = () => page.waitForSelector('.m-sheet.modal', { state: 'detached', timeout: 8000 });

test('a wrong or empty PIN keeps the approval on the phone and says why; the right one answers it', async () => {
  let done = null;
  const asked = askT3('wipe the drive').then((r) => { done = r; });
  await page.waitForSelector('.m-sheet.modal.open .m-pin');
  await page.waitForFunction(() => !document.querySelector('.m-appr-buttons .m-primary').disabled);
  await approveButton().click(); // no PIN at all
  await sheetSays('needs the desktop app on the PC or the PIN');
  await page.fill('.m-sheet.modal .m-pin', '000000');
  await approveButton().click();
  await sheetSays('wrong PIN');
  assert.equal(done, null, 'still waiting on the PC');
  assert.equal(await page.locator('.m-sheet.modal').count(), 1);
  await page.fill('.m-sheet.modal .m-pin', PIN);
  await approveButton().click();
  await asked;
  assert.equal(done.approved, true);
  await sheetGone();
});

test('an answer lost on a dead connection leaves the approval there to answer again', async () => {
  const asked = askT3('wipe the other drive');
  await page.waitForSelector('.m-sheet.modal.open .m-pin');
  await page.waitForFunction(() => !document.querySelector('.m-appr-buttons .m-primary').disabled);
  wire().dead = true;
  await page.locator('.m-appr-buttons .m-secondary').click(); // Deny, into the void
  await sheetSays('did not answer|connection');
  assert.equal(rig.gate.pending().length, 1, 'the PC still waits');
  await link('(m) => m.retry()');
  await online();
  await page.waitForFunction(() => !document.querySelector('.m-appr-buttons .m-secondary').disabled);
  await page.locator('.m-appr-buttons .m-secondary').click();
  assert.equal((await asked).approved, false);
  await sheetGone();
});

// ---- a dead connection is noticed -----------------------------------------------------------------------------------------------
const wake = (event) => page.evaluate((e) => (e === 'online' ? window : document).dispatchEvent(new Event(e)), event);

test('a socket that died without closing is replaced when the app is looked at again or the network is back', async () => {
  for (const event of ['visibilitychange', 'online']) {
    await reload();
    const before = sockets.length;
    wire().dead = true;
    await wake(event);
    await waitFor(() => sockets.length > before, { timeout: 8000 });
    await online();
  }
});

test('a live socket is kept: the ping is answered', async () => {
  await reload();
  const before = sockets.length;
  await wake('visibilitychange');
  await page.waitForTimeout(5000);
  assert.ok(wire().sent.some((m) => m.includes('"ping"')), 'it asked');
  assert.equal(sockets.length, before);
});

test('while the app stays open the connection is asked about now and then', async () => {
  await page.clock.install();
  await reload();
  const before = sockets.length;
  wire().dead = true;
  await page.clock.runFor(26_000);
  await page.clock.runFor(5_000);
  await page.clock.resume();
  await waitFor(() => sockets.length > before, { timeout: 8000 });
});

// ---- the desktop app's link, the same -------------------------------------------------------------------------------------------
async function openDesktop() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript((s) => localStorage.setItem('jarvis.server', s), JSON.stringify({ enabled: true, url: `ws://localhost:${VITE_PORT}`, token: api.uiToken }));
  const desk = await ctx.newPage();
  await tapWire(desk);
  await desk.goto(`http://localhost:${VITE_PORT}/index.html`);
  await desk.waitForFunction("import('/src/core/server-link.js').then((m) => m.state.status === 'online')", null, { timeout: 30000 });
  return { ctx, desk };
}

test('the desktop app notices a dead connection too, and keeps a live one', async () => {
  const { ctx, desk } = await openDesktop();
  const before = sockets.length;
  await desk.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await desk.waitForTimeout(5000);
  assert.ok(wire().sent.some((m) => m.includes('"ping"')), 'it asked');
  assert.equal(sockets.length, before, 'an answered ping changes nothing');
  wire().dead = true;
  await desk.evaluate(() => window.dispatchEvent(new Event('online')));
  await waitFor(() => sockets.length > before, { timeout: 8000 });
  await ctx.close();
});

// ---- the permission mode shown is the server's ----------------------------------------------------------------------------------
const checkedMode = () => page.locator('.m-mode[aria-checked="true"]').textContent();
const modeSays = (re) => page.waitForFunction((s) => new RegExp(s, 'i').test(document.querySelector('.m-modes')?.parentElement.textContent ?? ''), re, { timeout: 6000 });

test('a mode the server refuses, or that never reached it, is not shown as chosen', async () => {
  await reload();
  await page.dispatchEvent('#m-title', 'click'); // hidden on an empty chat
  await page.waitForSelector('.m-mode');
  assert.equal(await checkedMode(), 'Auto');
  await page.click('.m-mode[data-mode="bypass"]'); // asks for the PIN first
  await page.fill('.m-pin', '000000');
  await page.click('.m-mode[data-mode="bypass"]');
  await modeSays('not changed');
  assert.equal(await checkedMode(), 'Auto');
  wire().client.close(); // offline for a moment
  await page.waitForSelector('#m-app:not([data-state="online"])');
  await page.click('.m-mode[data-mode="manual"]');
  await modeSays('not changed');
  assert.equal(await checkedMode(), 'Auto');
  await online();
  await page.click('.m-mode[data-mode="manual"]');
  await page.waitForFunction(() => document.querySelector('.m-mode[data-mode="manual"]').getAttribute('aria-checked') === 'true');
  await page.click('.m-mode[data-mode="auto"]');
  await page.waitForFunction(() => document.querySelector('.m-mode[data-mode="auto"]').getAttribute('aria-checked') === 'true');
});
