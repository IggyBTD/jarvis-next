// The skeleton that stands in for an artifact while it is written (skeleton.js): there from the first words, the same node all along (or the
// highlight would start over at every paint), gone with the reply, still with reduced motion. SHOTS_DIR writes pictures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5324, SHOTS = process.env.SHOTS_DIR;
let rig; let api; let vite; let browser;

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const artifact = (type, title, body) => `Here it is.\n\n<jarvis-artifact id="a-${type}" type="${type}" title="${title}">\n${body}\n</jarvis-artifact>\n`;

for (const [ui, file] of [['nodes', 'index.html'], ['classic', 'classic.html']]) {
  test(`${ui}: a skeleton of the coming kind while an artifact is written, one node, gone at the end`, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
    try {
      const page = await ctx.newPage();
      await page.addInitScript(([url, token, design]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.ui', design); }, [api.wsUrl, api.uiToken, ui]);
      await page.goto(`http://localhost:${VITE_PORT}/${file}`);
      await page.waitForSelector('#target-switch:not([hidden])', { timeout: 30000 });
      for (const [type, kind] of [['html', 'page'], ['chart', 'chart'], ['table', 'table']]) {
        rig.model.script({ content: artifact(type, 'A thing', '<p>word</p>\n'.repeat(60)), chunk: 12, delayMs: 40 });
        await page.fill('#hud-chat-input', `make a ${type}`);
        await page.keyboard.press('Enter');
        const skel = page.locator(`.art-skel[data-kind="${kind}"]`);
        await skel.waitFor({ timeout: 15000 });
        await skel.evaluate((e) => { e.dataset.same = '1'; });
        await page.waitForTimeout(500);
        assert.equal(await skel.getAttribute('data-same'), '1', 'not made again while the text streams');
        assert.equal(await skel.evaluate((e) => getComputedStyle(e, '::after').animationName), 'skel-roll');
        if (SHOTS && type !== 'table') await page.screenshot({ path: path.join(SHOTS, `skeleton-${ui}-${kind}.png`) });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        assert.equal(await skel.evaluate((e) => getComputedStyle(e, '::after').display), 'none');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.waitForSelector('#dock-stop', { state: 'hidden', timeout: 30000 });
        assert.equal(await page.locator('.art-skel').count(), 0);
      }
    } finally { await ctx.close(); }
  });
}
