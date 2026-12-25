// The history of the window's own tabs, with the same stand-in for the window as panel-web.test.js: what the window reports is what is recorded.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const PORT = 5322;
let rig, api, vite, browser;
const errors = [];
before(async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${PORT}`); } });
  api = await startApi(rig, { browserView: { act: async () => ({ status: 'ok', window: true }), stream: async () => { throw Object.assign(new Error('no'), { status: 409 }); }, shot: async () => null } });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

async function open(file, { viewport = { width: 1600, height: 900 }, zoom = '1', colorScheme = 'dark' } = {}) {
  const context = await browser.newContext({ viewport, colorScheme }), page = await context.newPage(); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token, z, classic]) => {
    localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.zoom', z); if (classic) localStorage.setItem('jarvis.ui', 'classic');
    window.said = []; window.ipc = { postMessage: (m) => { if (m[0] === '{') window.said.push(JSON.parse(m)); } };
    window.hear = (detail) => window.dispatchEvent(new CustomEvent('jarvis:web', { detail })); window.jarvisTabs = 1;
  }, [api.wsUrl, api.uiToken, zoom, file.includes('classic')]);
  await page.goto(`http://localhost:${PORT}/${file}`);
  await showBrowser(page);
  return page;
}
async function showBrowser(page) {
  await page.waitForSelector('#target-switch:not([hidden])');
  if (!await page.locator('.bw-url').isVisible()) { await page.click('#ws-add'); await page.click('[data-open="browser"]'); }
  await page.waitForSelector('.bw-url'); await page.waitForFunction(() => window.said.some((m) => m.web === 'hello'));
}
const last = (page, web) => page.evaluate((w) => window.said.filter((m) => m.web === w).at(-1), web);
const TAB = { id: 1, side: 'you', lent: false, home: false, title: 'Mine', url: 'https://a.example/x', icon: '', loading: false, fresh: false };
const state = (page, tabs = [TAB]) => page.evaluate((m) => window.hear(m), { type: 'state', tabs, shown: tabs[0]?.id ?? null, back: false, forward: false, ready: true });
const icon = (c) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="${c}"/></svg>`)}`;
const titles = (page) => page.locator('.bw-h-title').allTextContents();
const VISITS = [['https://news.example/world', 'World news today', 'teal'], ['https://www.cats.example/', 'All about cats', 'orange'], ['https://docs.example/guide?page=2', 'The guide, page two: how a very long title behaves in a narrow panel', 'slateblue']];
async function visits(page) { for (const [url, title, c] of VISITS) { await state(page, [{ ...TAB, url, title, loading: true }]); await state(page, [{ ...TAB, url, title, icon: icon(c) }]); } }

for (const file of ['classic.html', 'index.html']) test(`${file}: visited, listed, searched, opened, removed, cleared, and there after a restart`, async () => {
  const page = await open(file), history = page.locator('.bw-history'), button = page.locator('.bw-past');
  await visits(page);
  await state(page, [{ ...TAB, side: 'jarvis', url: 'https://his.example/', title: 'His' }, { ...TAB, id: 2, url: 'about:blank', title: '' }]);
  await state(page, [{ ...TAB, url: VISITS[2][0], title: VISITS[2][1] }]); // a reload
  await waitFor(async () => (await last(page, 'place'))?.on);
  await button.click(); await history.waitFor();
  await waitFor(async () => (await last(page, 'place')).on === false); // the web page is out of the way of the list
  assert.equal(await page.evaluate(() => document.activeElement.className.includes('bw-h-search')), true);
  assert.deepEqual(await titles(page), VISITS.map((v) => v[1]).reverse()); assert.equal(await page.locator('.bw-h-date h4').textContent(), 'Today');
  await page.keyboard.type('cats'); assert.deepEqual(await titles(page), ['All about cats']);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await history.waitFor({ state: 'hidden' });
  assert.deepEqual(await last(page, 'go'), { web: 'go', url: 'https://www.cats.example/', tab: 1 });
  await state(page); await waitFor(async () => (await last(page, 'place')).on);
  // Ctrl+H, from the address field too; a new tab with Ctrl and with the middle button; Esc
  await page.focus('.bw-url'); await page.keyboard.press('Control+h'); await history.waitFor();
  await page.locator('.bw-h-open').filter({ hasText: 'World news' }).click({ modifiers: ['Control'] }); assert.deepEqual(await last(page, 'go'), { web: 'go', url: VISITS[0][0] });
  await button.click(); await page.locator('.bw-h-open').filter({ hasText: 'All about' }).click({ button: 'middle' }); assert.deepEqual(await last(page, 'go'), { web: 'go', url: VISITS[1][0] });
  await button.click(); await page.keyboard.press('Escape'); await history.waitFor({ state: 'hidden' }); assert.equal(await page.evaluate(() => document.activeElement.classList.contains('bw-past')), true);
  // one entry, then the list is still there after the app is loaded again, and then the day
  await button.click(); const had = (await titles(page)).length;
  await page.locator('.bw-h-row').filter({ hasText: 'All about cats' }).getByRole('button', { name: /^Remove/ }).click(); assert.equal((await titles(page)).length, had - 1);
  await page.reload(); await showBrowser(page); await state(page, []); await button.click(); await page.locator('.bw-h-title').first().waitFor();
  assert.equal((await titles(page)).length, had - 1);
  await page.click('.bw-h-day'); assert.equal((await titles(page)).length, 0); assert.match(await page.textContent('.bw-h-none'), /stays on this computer/);
  await page.click('.bw-history .icon-btn'); await state(page); await state(page, [{ ...TAB, url: 'https://b.example/', title: 'B' }]); await button.click();
  await page.click('text=Clear history'); await page.waitForSelector('#ask-dialog[open]'); await page.click('#ask-dialog .av-btn:not(.danger)'); assert.ok((await titles(page)).length);
  await page.click('.bw-h-head .av-btn'); await page.click('#ask-dialog .av-btn.danger'); await page.locator('.bw-h-none').waitFor();
  assert.deepEqual(errors, []); await page.context().close();
});

test('the address field suggests from the history, over the web page', async () => {
  const page = await open('index.html'); await visits(page); await state(page); await waitFor(async () => (await last(page, 'place'))?.on);
  const list = page.locator('.bw-suggest'), url = page.locator('.bw-url');
  await url.click(); await url.fill(''); await page.keyboard.type('exa');
  await list.waitFor(); assert.equal(await list.locator('li').count(), 4); assert.equal(await url.getAttribute('aria-expanded'), 'true');
  await waitFor(async () => (await last(page, 'cover'))); // the view makes room, as for a menu
  await page.keyboard.press('Escape'); await list.waitFor({ state: 'hidden' }); assert.equal(await url.inputValue(), 'exa');
  await page.keyboard.type('mple/gu'); await list.waitFor(); await page.keyboard.press('ArrowDown'); assert.equal(await url.getAttribute('aria-activedescendant'), 'bw-s-0');
  await page.keyboard.press('Enter'); await list.waitFor({ state: 'hidden' }); assert.deepEqual(await last(page, 'go'), { web: 'go', url: VISITS[2][0], tab: 1 });
  await url.click(); await url.fill('cats'); await list.locator('li').click(); assert.equal((await last(page, 'go')).url, VISITS[1][0]);
  await url.click(); await url.fill('zzz'); assert.equal(await list.isVisible(), false); await page.keyboard.press('Enter'); assert.match((await last(page, 'go')).url, /duckduckgo/);
  assert.deepEqual(errors, []); await page.context().close();
});

if (process.env.SHOTS) test('pictures', async () => {
  for (const [file, size, zoom] of [['classic.html', { width: 2560, height: 1440 }, '1.3'], ['classic.html', { width: 1280, height: 800 }, '1'], ['index.html', { width: 1280, height: 800 }, '1'], ['index.html', { width: 1000, height: 800 }, '1']]) for (const colorScheme of ['dark', 'light']) {
    const page = await open(file, { viewport: size, zoom, colorScheme }), name = `${file.split('.')[0]}-${size.width}-${colorScheme}`, shot = async (what) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(process.env.SHOTS, `${what}-${name}.png`) }); };
    await visits(page); await state(page); await page.click('.bw-past'); await page.locator('.bw-h-title').first().waitFor(); await page.keyboard.press('ArrowDown'); await shot('list');
    await page.keyboard.press('Escape'); await page.locator('.bw-url').click(); await page.locator('.bw-url').fill('exa'); await page.keyboard.type('m'); await page.keyboard.press('ArrowDown'); await shot('suggest');
    await page.context().close();
  }
});
