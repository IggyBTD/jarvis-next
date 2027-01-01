// A link inside an HTML artifact stays inside it. A srcdoc frame resolves links against the app's address, so without the guard
// "#section" or "page2.html" loads the whole app into the preview. Run alone: node --test tests/browser/artifact-links.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5197;
let vite; let browser; let page;

before(async () => {
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`http://localhost:${VITE_PORT}`);
});

after(async () => {
  await browser?.close();
  await vite?.close();
});

test('links in an HTML artifact never load the app into the frame', async () => {
  await page.evaluate(async () => {
    const { buildSrcdoc } = await import('/src/core/artifact-renderer.js');
    const f = document.createElement('iframe');
    f.id = 'probe';
    f.setAttribute('sandbox', 'allow-scripts');
    f.style.cssText = 'position:fixed;inset:0;width:600px;height:400px;z-index:99999;background:#fff';
    f.srcdoc = await buildSrcdoc('html', '<nav><a id="jump" href="#two">Two</a> <a id="file" href="about.html"><b>About</b></a> <a id="root" href="/">Home</a></nav><div style="height:900px">one</div><h2 id="two">Page two</h2><div onclick="event.stopPropagation()"><a id="menu" href="menu.html">Menu</a></div><a id="own" href="#two" onclick="event.stopPropagation(); event.preventDefault()">Own</a>');
    document.body.append(f);
  });
  const frame = await (await page.waitForSelector('#probe')).contentFrame();
  await frame.waitForSelector('#two', { state: 'attached' });
  await frame.evaluate(() => document.querySelector('#own').click());
  await page.waitForTimeout(300);
  assert.equal(await frame.evaluate(() => location.hash), '', 'a link the page handles itself is left to the page');
  for (const link of ['#file', '#root', '#menu', '#jump']) {
    await frame.evaluate((s) => { scrollTo(0, 0); document.querySelector(s).click(); }, link);
    await page.waitForTimeout(300);
    assert.equal(await frame.evaluate(() => document.getElementById('two')?.textContent), 'Page two', `${link} left the artifact`);
  }
  assert.equal(await frame.evaluate(() => location.hash), '#two');
  assert.ok(await frame.evaluate(() => scrollY > 100), 'the fragment link scrolls to its section');
});
