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
        const skel = page.locator(`#chat-output .art-skel[data-kind="${kind}"]`);
        await skel.waitFor({ timeout: 15000 });
        await skel.evaluate((e) => { e.dataset.same = '1'; });
        await page.waitForTimeout(500);
        assert.equal(await skel.getAttribute('data-same'), '1', 'not made again while the text streams');
        assert.equal(await skel.evaluate((e) => getComputedStyle(e.querySelector('i'), '::after').animationName), 'skel-roll', 'the highlight is on the blocks');
        assert.equal(await skel.evaluate((e) => getComputedStyle(e, '::after').animationName), 'none', 'and not on the ground between them');
        // the whole page in the panel, in a tab of its own
        const big = page.locator(`#ws-body .art-skel.is-page[data-kind="${kind}"]`);
        await big.waitFor({ timeout: 5000 });
        assert.equal(await page.locator('.ws-tab[aria-selected="true"] .t-text').textContent(), 'A thing');
        // one band: at one moment it stands at the same place in every block of a row
        const off = await big.evaluate((e) => { for (const r of e.querySelectorAll('.as-row')) { const at = [...r.querySelectorAll('i')].map((i) => i.getBoundingClientRect().left + parseFloat(getComputedStyle(i, '::after').left)); if (at.some((x) => Math.abs(x - at[0]) > 1)) return at; } return null; });
        assert.equal(off, null, 'every block shows its window on the same band');
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `skeleton-${ui}-${kind}.png`) });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        assert.equal(await skel.evaluate((e) => getComputedStyle(e.querySelector('i'), '::after').display), 'none');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.waitForSelector('#dock-stop', { state: 'hidden', timeout: 30000 });
        await page.waitForFunction(() => !document.querySelector('.art-skel'), null, { timeout: 5000 });
        assert.equal(await page.locator('.ws-pane:not([hidden]) .av-body > *').count(), 1, 'the finished one stands in its tab');
        assert.equal(await page.locator(`.ws-tab[data-id="a-${type}"]`).count(), 1);
      }
    } finally { await ctx.close(); }
  });
}

test('the skeleton page: closed by hand it stays closed, stopped before a word it goes, another tab stays in front', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await ctx.newPage();
    await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [api.wsUrl, api.uiToken]);
    await page.goto(`http://localhost:${VITE_PORT}/index.html`);
    await page.waitForSelector('#target-switch:not([hidden])', { timeout: 30000 });
    const ask = async (id, body = '<p>word</p>\n'.repeat(40), more = {}) => {
      rig.model.script({ content: artifact('html', id, body).replace('a-html', id), chunk: 12, delayMs: 40, ...more });
      await page.fill('#hud-chat-input', `make ${id}`);
      await page.keyboard.press('Enter');
      await page.waitForSelector(`.ws-tab[data-id="${id}"]`, { timeout: 15000 });
    };
    const over = () => page.waitForSelector('#dock-stop', { state: 'hidden', timeout: 30000 });

    await ask('one');
    await page.locator('.ws-tab[data-id="one"] .t-x').click();
    await over();
    assert.equal(await page.locator('.ws-tab[data-id="one"]').count(), 0, 'not opened again, also not when it is done');
    await page.locator('.artifact-card[data-artifact="one"]').click();
    assert.equal(await page.locator('.ws-tab[data-id="one"]').getAttribute('aria-selected'), 'true', 'its card opens it');

    await ask('two');
    await page.locator('.ws-tab[data-id="one"] .t-label').click();
    await over();
    assert.equal(await page.locator('.ws-tab[data-id="one"]').getAttribute('aria-selected'), 'true', 'the tab he went to stays in front');
    await page.locator('.ws-tab[data-id="two"] .t-label').click();
    await page.waitForFunction(() => !document.querySelector('.art-skel'), null, { timeout: 5000 });
    assert.equal(await page.locator('.ws-pane:not([hidden]) .wb-frame').count(), 1);

    await ask('three', ' '.repeat(3000));
    await page.click('#dock-stop');
    await over();
    assert.equal(await page.locator('.ws-tab[data-id="three"]').count(), 0, 'nothing came: its tab goes');
    assert.equal(await page.locator('.art-skel').count(), 0);
  } finally { await ctx.close(); }
});
