// The node mesh is drawn at the screen's own pixels (node-mesh.js): one backing pixel for one device pixel, at any device scale and app zoom.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { ROOT } from '../../server/core/config.js';

const PORT = 5189;
let vite;
before(async () => {
  vite = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.js`, server: { port: PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
});
after(async () => { await vite?.close(); });

// every icon on screen: its backing store against its size on the glass (getBoundingClientRect has the CSS zoom)
const off = (page) => page.evaluate(() => [...document.querySelectorAll('canvas.orb')].filter((c) => c.offsetWidth)
  .map((c) => ({ css: c.offsetWidth, backing: c.width, device: c.getBoundingClientRect().width * devicePixelRatio }))
  .filter((c) => Math.abs(c.backing - c.device) > 1));

for (const dpr of [1, 1.5]) {
  test(`backing store = device pixels at dpr ${dpr}, zoom 1 and 1.3`, async (t) => {
    // a real device scale: the emulated one of a Playwright context does not reach devicePixelContentBoxSize
    const browser = await chromium.launch({ channel: 'chrome', args: [`--force-device-scale-factor=${dpr}`, '--window-size=1600,900'] });
    t.after(() => browser.close());
    const page = await (await browser.newContext({ viewport: null })).newPage();
    await page.goto(`http://localhost:${PORT}/index.html`);
    await page.waitForSelector('#chat-empty canvas.orb');
    await page.evaluate(async () => { // and one drawn by the worker
      const { meshIcon } = await import('/src/core/node-mesh.js');
      const c = meshIcon({ keep: true, busy: true });
      c.id = 'busy';
      c.style.cssText = 'position:fixed;left:0;top:0;z-index:99;--orb-size:32px';
      document.body.append(c);
    });
    for (const zoom of [1, 1.3]) {
      if (zoom !== 1) await page.evaluate(async () => { const { zoomBy } = await import('/src/core/zoom.js'); zoomBy(3); }); // while the page is up
      await page.waitForTimeout(600);
      assert.deepEqual(await off(page), [], `zoom ${zoom}`);
      assert.equal(await page.evaluate(() => document.getElementById('busy').width), Math.round(32 * dpr * zoom), 'the worker\'s icon');
    }
  });
}
