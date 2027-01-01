// The row under a message (Copy, Retry, Edit, the time and the numbers), the code box and the input card, in both designs; and that Edit and
// Retry are there with the server too (so-chat-edit.test.js tries what they do). Run alone: node --test tests/browser/replies.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5192;
let rig; let api; let vite; let browser;

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const CODE = 'Run this:\n\n```bash\nnpm install --save-dev ' + 'a-long-package-name '.repeat(12) + '\n```\n';
const idle = (page) => page.waitForSelector('#dock-stop', { state: 'hidden' });
const opacity = (loc) => loc.evaluate((e) => Number(getComputedStyle(e).opacity));
const menuItems = async (page, sel) => { await page.locator(sel).last().click({ button: 'right' }); const t = await page.locator('#app-menu button').allTextContents(); await page.keyboard.press('Escape'); return t; };

async function open(ui) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  await page.addInitScript(([url, token, design]) => {
    if (!localStorage.getItem('jarvis.server')) localStorage.setItem('jarvis.server', JSON.stringify({ url, token }));
    localStorage.setItem('jarvis.ui', design);
  }, [api.wsUrl, api.uiToken, ui]);
  return page;
}

for (const [ui, file] of [['nodes', 'index.html'], ['classic', 'classic.html']]) {
  test(`${ui}: one row under a reply, Edit under each message and Retry under the newest reply, also in a chat opened again`, async () => {
    const page = await open(ui);
    await page.goto(`http://localhost:${VITE_PORT}/${file}`);
    await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
    assert.ok(await page.evaluate(() => { const h = document.getElementById('composer-card').offsetHeight; return h >= 46 && h <= 50; }), 'the input card is about 48 high with one line');
    const send = async (text, ...script) => { rig.model.script(...script); const n = await page.locator('button.chat-facts').count(); await page.fill('#hud-chat-input', text); await page.keyboard.press('Enter'); await waitFor(async () => await page.locator('button.chat-facts').count() > n); await idle(page); };
    await send('first', { content: 'First answer.' });
    await send('second', { content: CODE });
    await page.mouse.move(2, 2);

    const rows = page.locator('.chat-line.assistant > .chat-meta');
    await waitFor(async () => await opacity(rows.nth(1)) === 1 && await opacity(rows.nth(0)) === 0); // the newest shows, the older one waits
    const y = await page.locator('.chat-line.user').nth(1).evaluate((e) => e.offsetTop);
    await page.locator('.chat-line.assistant').first().hover();
    await waitFor(async () => await opacity(rows.nth(0)) === 1);
    assert.equal(await page.locator('.chat-line.user').nth(1).evaluate((e) => e.offsetTop), y, 'nothing moves when a row appears');
    await page.mouse.move(2, 2);
    await rows.nth(0).locator('.chat-copy').focus();
    await waitFor(async () => await opacity(rows.nth(0)) === 1); // keyboard focus shows it too

    // one line of 28 px buttons; the numbers are in the name and the tooltip, and open in place from the keyboard
    assert.equal(await rows.nth(1).evaluate((e) => e.offsetHeight), 28);
    const facts = rows.nth(1).locator('button.chat-facts');
    assert.match(await facts.textContent(), /PC .*tok\/s.*\d+ tokens.*to first token/);
    assert.match(await facts.getAttribute('data-tip'), /tok\/s.*\d+ tokens/);
    await facts.focus();
    await page.keyboard.press('Enter');
    assert.equal(await facts.getAttribute('aria-expanded'), 'true');
    assert.ok(await rows.nth(1).locator('.chat-stats').evaluate((e) => e.offsetWidth) > 60);

    // Copy: the Markdown of the reply, a tick, then the copy icon again
    const copy = rows.nth(1).locator('.chat-copy');
    await copy.click();
    await waitFor(async () => await copy.getAttribute('aria-label') === 'Copied');
    assert.equal(await copy.locator('.ic-check').count(), 1);
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Run this:\s+```bash/);
    await waitFor(async () => await copy.getAttribute('aria-label') === 'Copy reply' && await copy.locator('.ic-copy').count() === 1);
    await page.locator('.chat-line.user').first().hover();
    await page.locator('.chat-line.user .chat-copy').first().click();
    await waitFor(async () => await page.evaluate(() => navigator.clipboard.readText()) === 'first');

    // the code box: the code starts at the top, a long line scrolls, Copy never lies over it
    const box = await page.locator('.code-box').evaluate((b) => { const r = (s) => b.querySelector(s).getBoundingClientRect(); const pre = r('pre'), btn = r('.copy-btn'), top = b.getBoundingClientRect().top; const p = b.querySelector('pre'); return { preTop: pre.top - top, apart: btn.left >= pre.right, scrolls: p.scrollWidth > p.clientWidth, h: btn.height }; });
    assert.ok(box.preTop <= 1 && box.apart && box.scrolls && box.h >= 24, JSON.stringify(box));
    await page.locator('.code-box .copy-btn').focus();
    await page.keyboard.press('Enter');
    await waitFor(async () => /^npm install/.test(await page.evaluate(() => navigator.clipboard.readText())));

    // Edit and Retry: buttons and right-click
    const both = async () => {
      await waitFor(async () => await page.locator('.chat-edit').count() === 2);
      assert.equal(await page.locator('.chat-regen').count(), 1);
      assert.ok((await menuItems(page, '.chat-line.assistant .chat-text')).includes('Regenerate answer'));
      assert.ok((await menuItems(page, '.chat-line.user:has(.chat-edit) .chat-text')).includes('Edit and resend'));
    };
    await both();
    await page.reload();
    await page.waitForSelector('.chat-line.assistant .chat-copy');
    await both();
    await page.context().close();
  });
}
