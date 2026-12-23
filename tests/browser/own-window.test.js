// JARVIS's own frameless window (window/src/main.rs) from the page's side: with `window.ipc` there, the page draws the three window buttons, moves
// and sizes the window, and keeps its own controls out from under them. In a plain browser none of it exists.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { ROOT } from '../../server/core/config.js';

const PORT = 5190;
let vite, browser;
before(async () => {
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); });

async function open(file, own = true) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, colorScheme: 'dark' });
  await page.addInitScript((yes) => { window.said = []; if (yes) window.ipc = { postMessage: (m) => window.said.push(m) }; if (location.pathname.includes('classic')) localStorage.setItem('jarvis.ui', 'classic'); }, own);
  await page.goto(`http://localhost:${PORT}/${file}`);
  await page.waitForFunction(() => document.documentElement.dataset.shell);
  return page;
}
const said = (page) => page.evaluate(() => window.said.splice(0));

for (const file of ['index.html', 'classic.html']) {
  test(`${file}: the buttons, the strips and the edges tell the window what to do`, async () => {
    const page = await open(file);
    assert.deepEqual(await said(page), ['state']);
    for (const b of ['min', 'max', 'close']) await page.click(`#win-${b}`);
    assert.deepEqual(await said(page), ['min', 'max', 'close']);

    const strip = await page.locator('.col-head .col-grow').boundingBox();
    const at = [strip.x + strip.width / 2, strip.y + strip.height / 2];
    await page.mouse.move(...at); await page.mouse.down(); await page.mouse.up();
    assert.deepEqual(await said(page), ['drag']);
    await page.mouse.dblclick(...at);
    assert.equal((await said(page)).at(-1), 'max');
    await page.click('#side-toggle'); await page.click('#side-show, #side-toggle');
    assert.deepEqual(await said(page), []); // a button on the strip is a button

    for (const [edge, x, y] of [['n', 500, 1], ['e', 1278, 300], ['s', 500, 638], ['w', 1, 300], ['ne', 1278, 2], ['sw', 2, 638]]) {
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up();
      assert.deepEqual(await said(page), [edge]);
    }
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('jarvis:window', { detail: { maximized: true } })));
    assert.equal(await page.getAttribute('#win-max', 'aria-label'), 'Restore');
    await page.mouse.click(1279, 1); // the very corner of a full screen closes, as everywhere in Windows
    assert.deepEqual(await said(page), ['close']);
    await page.close();
  });
}

test('speech mode: nothing of the page is under the window buttons', async () => {
  const page = await open('index.html');
  await page.keyboard.press('Control+Shift+J');
  await page.waitForFunction(() => document.body.dataset.page === 'jarvis');
  const gap = await page.evaluate(() => { const pc = document.getElementById('jm-pc'); pc.hidden = false; if (!pc.children.length) pc.innerHTML = '<dt>a</dt><dd>1</dd>'; return pc.getBoundingClientRect().top - document.getElementById('titlebar').getBoundingClientRect().bottom; });
  assert.ok(gap >= 0, `the readings start ${gap} px under the buttons`);
  await page.close();
});

test('in a browser there are no window buttons and no edges', async () => {
  const page = await open('index.html', false);
  assert.equal(await page.isVisible('#titlebar'), false);
  assert.equal(await page.locator('.win-edge').count(), 0);
  await page.close();
});
