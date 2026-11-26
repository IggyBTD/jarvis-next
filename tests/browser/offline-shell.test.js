// The offline shell (src/sw.js): after one visit a device keeps the app's files, so the page still opens with the server gone and says it
// is not connected; nothing from /api is ever saved. Needs dist/ built. Run alone: node --test --test-force-exit tests/browser/offline-shell.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { ROOT } from '../../server/core/config.js';

const built = fs.existsSync(path.join(ROOT, 'dist', 'sw.js'));

test('the phone and desktop pages open with the server stopped', { skip: !built && 'dist/ is not built' }, async () => {
  const r = await makeRig();
  const api = await startApi(r);
  const browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  try {
    const ctx = await browser.newContext();
    await ctx.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.phone', JSON.stringify({ token })); }, [api.wsUrl, api.uiToken]);
    const page = await ctx.newPage();
    for (const p of ['/mobile.html', '/']) {
      await page.goto(`${api.url}${p}`);
      await page.evaluate(() => navigator.serviceWorker.ready);
      // the first install lists and saves the pages
      await page.waitForFunction(async () => (await caches.keys()).length > 0 && (await (await caches.open((await caches.keys())[0])).keys()).length > 20, null, { timeout: 15000 });
    }
    const saved = await page.evaluate(async () => { const c = await caches.open((await caches.keys())[0]); return (await c.keys()).map((k) => new URL(k.url).pathname); });
    assert.ok(saved.includes('/mobile.html') && saved.includes('/index.html'), 'the pages are saved');
    assert.ok(!saved.some((u) => /^\/(api|v1|health|ws)(\/|$)/.test(u)), 'nothing from the API is saved');

    await page.goto('about:blank'); // close the page's socket, or the server waits for it
    await api.close(); // the PC is off
    await page.goto(`${api.url}/mobile.html`);
    await page.waitForSelector('#m-app', { timeout: 10000 });
    assert.ok(await page.locator('#m-composer').count(), 'the phone app opens from the saved copy');
    await page.waitForFunction(() => document.querySelector('#m-banner') && !document.querySelector('#m-banner').hidden, null, { timeout: 15000 });
    const banner = (await page.locator('#m-banner-text').textContent()) ?? '';
    assert.match(banner, /reach|connect|offline|PC/i, `says it is not connected: "${banner}"`);

    await page.goto(`${api.url}/`);
    await page.waitForSelector('#hud-chat-input', { timeout: 10000 });
    assert.ok(await page.locator('#hud-chat-input').count(), 'the desktop page opens from the saved copy');
  } finally { await browser.close(); await api.close().catch(() => {}); await r.close(); }
});
