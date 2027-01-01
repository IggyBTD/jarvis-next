// The server is the only way (docs/decisions.md, SO): a window with no address or key says so and keeps what is typed, and a setting saved
// by an older version ("enabled": false) does not shut anybody out. Run alone: node --test tests/browser/so-connect.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5264;
let rig; let api; let vite; let browser;

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

async function open(file, saved) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const outside = [];
  page.on('request', (r) => { if (/chat\/completions|:1234\b/.test(r.url())) outside.push(r.url()); });
  if (saved) await page.addInitScript((s) => { if (!localStorage.getItem('jarvis.server')) localStorage.setItem('jarvis.server', s); }, JSON.stringify(saved));
  await page.goto(`http://localhost:${VITE_PORT}/${file}`);
  await page.waitForSelector('#hud-chat-input');
  return { page, outside };
}

for (const file of ['index.html', 'classic.html']) {
  test(`${file}: a window never connected says so, keeps what is typed and offers Settings; pairing there connects it`, async () => {
    const { page, outside } = await open(file);
    await waitFor(async () => /not connected to a JARVIS server yet/.test(await page.textContent('#link-banner')));
    await page.fill('#hud-chat-input', 'do not lose me');
    await page.keyboard.press('Enter');
    await waitFor(async () => /was not sent/.test(await page.textContent('#link-banner')));
    assert.equal(await page.inputValue('#hud-chat-input'), 'do not lose me');
    assert.equal(await page.locator('.chat-line').count(), 0);
    await page.locator('#link-banner button', { hasText: 'Open Settings' }).click();
    await page.waitForSelector('#srv-url', { state: 'visible' });
    assert.equal(await page.locator('#srv-enabled').count(), 0);
    await page.fill('#srv-url', api.wsUrl);
    await page.fill('#srv-token', api.uiToken);
    await page.click('#srv-save');
    await waitFor(async () => await page.textContent('#srv-status') === 'Connected');
    assert.deepEqual(outside, []);
    await page.context().close();
  });
}

test('an old saved "enabled": false with a key connects all the same', async () => {
  const { page, outside } = await open('index.html', { enabled: false, url: api.wsUrl, token: api.uiToken });
  await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
  rig.model.script({ content: 'Still here.' });
  await page.fill('#hud-chat-input', 'hello');
  await page.keyboard.press('Enter');
  await waitFor(async () => /Still here\./.test(await page.textContent('#chat-output')));
  assert.deepEqual(outside, []);
  await page.context().close();
});
