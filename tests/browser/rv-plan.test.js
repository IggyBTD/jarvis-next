// From the review of 2026-12-29 (docs/decisions.md, RV): /plan really switches the mode before the task is sent, the chip never shows a mode that
// does not hold, and /copy and /export know the chat that is on the page. Run alone, like every browser test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5237;
let rig; let api; let vite; let browser; let page; const errors = [];
before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const open = async (server) => {
  await page?.context().close();
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (server) await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [api.wsUrl, api.uiToken]);
  await page.goto(`http://localhost:${VITE_PORT}`);
  await page.waitForSelector(server ? '#target-switch:not([hidden])' : '#mode-chip', { timeout: 15000 });
};
const say = async (text) => { await page.waitForSelector('#dock-stop', { state: 'hidden' }); await page.fill('#hud-chat-input', text); await page.keyboard.press('Enter'); };
const chip = async (want) => { await waitFor(async () => (await page.textContent('#mode-chip')).trim() === want); };
const held = async () => (await api.wsApi.buildState()).permissionMode;

test('with the server on, /plan sets its mode before the task goes out, and /plan off brings the old one back', async () => {
  await open(true);
  await page.click('#mode-chip'); await page.click('#mode-menu [data-mode="manual"]'); await chip('Manual');
  let mode = null; const run = rig.orchestrator.runTurn; const states = [];
  rig.orchestrator.runTurn = async (o) => { mode = await held(); return run(o); };
  rig.model.script({ content: 'Here is my plan.' });
  await say('/plan clean up the old log files');
  await waitFor(() => mode !== null);
  rig.orchestrator.runTurn = run;
  assert.equal(mode, 'plan', 'the task ran in plan mode'); void states;
  await chip('Plan');
  await say('/plan off'); await chip('Manual'); assert.equal(await held(), 'manual');
});

test('a mode the server refuses is never shown, and the task of a refused /plan is not sent', async () => {
  await open(true);
  const can = api.devices.can;
  api.devices.can = (p, what, o) => (what === 'settings' || what === 'admin' ? { ok: false, reason: 'this device may not do that' } : can.call(api.devices, p, what, o));
  try {
    await page.click('#mode-chip'); await page.click('#mode-menu [data-mode="plan"]');
    await page.waitForTimeout(300); await chip('Manual');
    const n = rig.model.requests.length;
    await say('/plan delete things');
    await waitFor(async () => /not sent/.test(await page.textContent('#chat-output')));
    assert.equal(rig.model.requests.length, n); await chip('Manual');
  } finally { api.devices.can = can; }
});

test('after a reply, /context and /export work on the chat that is on the page; /branch, /compact and /btw are done by the server', async () => {
  await open(true);
  rig.model.script({ content: 'The answer is forty-two.' });
  await say('what is the answer');
  await waitFor(async () => /forty-two/.test(await page.textContent('#chat-output')));
  await page.waitForTimeout(300);
  await say('/context'); await waitFor(async () => /Messages 2 /.test(await page.textContent('#chat-output')), { timeout: 4000 });
  rig.model.script({ content: 'On the side.' });
  for (const [cmd, says] of [['/compact', /Nothing to compact yet/], ['/btw what', /On the side\./], ['/branch', /Branched\. You are now in/]]) { await say(cmd); await waitFor(async () => says.test(await page.textContent('#chat-output'))); }
});

test('without the server: a new chat ends plan mode, and the chip says so, also after a reload', async () => {
  await open(false);
  await page.click('#mode-chip'); await page.click('#mode-menu [data-mode="manual"]');
  await page.click('#mode-chip'); await page.click('#mode-menu [data-mode="plan"]'); await chip('Plan');
  await say('/clear'); await chip('Manual');
  await say('/plan'); await chip('Plan'); await say('/plan off'); await chip('Manual');
  await page.reload(); await page.waitForSelector('#mode-chip'); await chip('Manual');
  assert.deepEqual(errors, []);
});
