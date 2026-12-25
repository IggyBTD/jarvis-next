// The padlock over the saved chats (src/core/chat-lock.js) in both designs and on the phone: no title ever shows while locked, the PIN
// field, search, the Memory and Projects pages, Lock, and a reload. The PIN here is invented. Pictures: SHOTS_DIR.
// Run alone: node --test tests/browser/chat-lock.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5323, SHOTS = process.env.SHOTS_DIR, PIN = '4711';
const PROJECTS = [{ id: 'trips', name: 'Trips folder', instructions: '', created: 1 }];
const TITLES = ['Zebra holiday', 'Quince jam', 'Trips folder'];
let rig; let api; let vite; let browser; const errors = [];

before(async () => {
  rig = await makeRig({ enableAll: true, memory: true, announce: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  for (const [id, title, extra] of [['c-zebra', 'Zebra holiday', { project: 'trips', pinned: true }], ['c-quince', 'Quince jam', {}]]) {
    const c = rig.conversations.create(id);
    Object.assign(c, { title, manual: true, ...extra });
    c.messages.push({ role: 'user', content: title }, { role: 'assistant', content: 'Done.' });
    rig.conversations.save(c);
  }
  api = await startApi(rig);
  api.chatLock.setByOwner(PIN);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
});
after(async () => {
  await browser?.close();
  await vite?.close();
  await api?.close();
  await rig?.close();
});

const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), scale: 'css' }); };
// every title that was ever in the page, from the first node on
const WATCH = (titles) => {
  window.__flashed = [];
  new MutationObserver(() => { const all = document.documentElement?.textContent ?? ''; for (const t of titles) if (all.includes(t) && !window.__flashed.includes(t)) window.__flashed.push(t); })
    .observe(document, { subtree: true, childList: true, characterData: true });
};
const flashed = (page) => page.evaluate(() => window.__flashed);

async function desktop(design) {
  // the owner's own screen: 2560x1440 at zoom 1.3
  const page = await browser.newPage({ viewport: { width: 2560, height: 1440 }, colorScheme: 'dark' });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(WATCH, TITLES);
  await page.addInitScript(([url, token, list, ui]) => {
    if (localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', '1');
    localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token }));
    localStorage.setItem('jarvis.projects', JSON.stringify(list));
    localStorage.setItem('jarvis.ui', ui);
    localStorage.setItem('jarvis.zoom', '1.3');
  }, [api.wsUrl, api.uiToken, PROJECTS, design === 'index' ? 'nodes' : 'classic']);
  await page.goto(`http://localhost:${VITE_PORT}/${design}.html`);
  await page.waitForSelector('#chat-list .lock-btn', { timeout: 15000 });
  return page;
}
const typePin = async (page, scope, pin = PIN) => { await page.locator(`${scope} .lock-pin`).pressSequentially(pin); };

for (const design of ['classic', 'index']) {
  test(`${design}: locked from the first paint, opened with the PIN, locked again by the button and by a reload`, async () => {
    const page = await desktop(design);
    await page.waitForTimeout(800);
    assert.deepEqual(await flashed(page), [], 'no title or folder name was ever on the page');
    assert.equal((await page.textContent('#chat-list')).trim(), 'Chats are locked');
    await shot(page, `${design}-locked`);

    await page.focus('#chat-list .lock-btn'); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => [document.activeElement.type, document.activeElement.inputMode, document.activeElement.autocomplete].join()), 'password,numeric,off');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'lock-btn');
    await page.keyboard.press('Enter');
    await typePin(page, '#chat-list', '1111');
    await waitFor(async () => (await page.textContent('#chat-list .lock-says')) === 'Wrong PIN.');
    await shot(page, `${design}-wrong`);
    await typePin(page, '#chat-list');
    await page.waitForSelector('#chat-list .chat-item[data-id="c-zebra"]');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'chats-lock', 'the focus lands on Lock');
    await shot(page, `${design}-open`);

    // open a chat, lock: it stays, the list and the way back to others do not
    await page.click('#chat-list .chat-item[data-id="c-quince"]');
    await waitFor(async () => (await page.textContent('#chat-output')).includes('Done.'));
    await page.click('#chat-list .chat-item[data-id="c-zebra"]');
    await waitFor(async () => (await page.textContent('#chat-title')) === 'Zebra holiday');
    await page.click('#chats-lock');
    await page.waitForSelector('#chat-list .lock-btn');
    assert.ok(!(await page.textContent('#chat-list')).includes('Quince'));
    assert.equal((await page.textContent('#chat-title')), 'Zebra holiday');
    assert.equal(await page.locator('#head-back').isDisabled(), true);
    // it can still talk
    rig.model.script({ content: 'Still here.' });
    await page.fill('#hud-chat-input', 'are you there');
    await page.press('#hud-chat-input', 'Enter');
    await waitFor(async () => (await page.textContent('#chat-output')).includes('Still here.'), 8000);

    // search asks for the PIN
    await page.keyboard.press('Control+k');
    await page.waitForSelector('.lock-pin');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'lock-pin');
    assert.equal(await page.locator('#chat-search').isVisible(), false);
    await page.keyboard.press('Escape');

    // the Memory page and a project's chats
    await page.click('#sidebar [data-page="memory"]');
    await page.waitForSelector('#memory-root .lock-btn');
    assert.ok(!(await page.textContent('#memory-root')).includes('Quince'));
    await shot(page, `${design}-memory`);
    // the classic design has the Projects page; the nodes design has a Chats page instead
    if (design === 'classic') {
      await page.click('#sidebar [data-page="projects"]');
      await page.click('.proj-card');
      await page.waitForSelector('#proj-root .lock-btn');
      assert.ok(!(await page.textContent('#proj-root')).includes('Zebra'));
      await shot(page, `${design}-project`);
      await page.click('#proj-root .lock-btn');
      await typePin(page, '#proj-root');
      await page.waitForSelector('#proj-root .proj-row');
      await page.waitForSelector('#chats-lock');
    } else {
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#chats-list .lock-pin');
      assert.ok(!(await page.textContent('#page-chats')).includes('Quince'));
      assert.equal(await page.locator('#chats-q').isVisible(), false);
      await shot(page, `${design}-chats`);
      await typePin(page, '#chats-list');
      await page.waitForSelector('#chats-list .chats-row');
      await page.waitForSelector('#chats-lock');
    }

    // a reload is locked, and keeps the open chat
    await page.reload();
    await page.waitForSelector('#chat-list .lock-btn', { timeout: 15000 });
    await waitFor(async () => (await page.textContent('#chat-output')).includes('Still here.'), 8000);
    assert.ok(!(await page.textContent('#sidebar')).includes('Quince'));

    // the Settings card
    await page.click('#sidebar [data-page="settings"]');
    await page.click('.set-nav-item[data-to="lock"]');
    await page.waitForSelector('#lock-current');
    await page.waitForTimeout(600);
    await shot(page, `${design}-settings`);
    await page.close();
  });
}

test('the phone: the drawer, the chat list sheet and the Memory page are locked until the PIN is typed', async () => {
  for (const file of ['mobile-classic.html', 'mobile.html']) {
    const ctx = await browser.newContext({ ...devices['iPhone 15'], colorScheme: 'dark' });
    try {
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(WATCH, TITLES);
      await page.addInitScript((ui) => localStorage.setItem('jarvis.ui', ui), file === 'mobile.html' ? 'nodes' : 'classic');
      await page.goto(`http://localhost:${VITE_PORT}/${file}#token=${api.uiToken}`);
      await page.waitForSelector('#m-app[data-state="online"]', { timeout: 15000 });
      await page.click('#m-menu');
      await page.waitForSelector('#m-d-list .lock-btn');
      await page.waitForTimeout(500);
      await shot(page, `${file.replace('.html', '')}-locked`);
      await page.click('#m-d-search');
      await page.waitForSelector('#m-d-list .lock-pin');
      assert.equal(await page.locator('#m-d-q').isVisible(), false);
      await shot(page, `${file.replace('.html', '')}-pin`);
      await page.click('#m-d-memory');
      await page.waitForSelector('#m-memory .lock-btn');
      assert.deepEqual(await flashed(page), []);
      await page.click('#m-tabs [data-tab="chat"]');
      await page.click('#m-menu');
      await page.click('#m-d-list .lock-btn');
      await typePin(page, '#m-d-list');
      await page.waitForSelector('#m-d-list .m-drow-title');
      assert.ok((await page.textContent('#m-d-list')).includes('Quince jam'));
      await shot(page, `${file.replace('.html', '')}-open`);
      await page.click('.m-dhead-act >> text=Lock');
      await page.waitForSelector('#m-d-list .lock-btn');
      assert.ok(!(await page.textContent('#m-drawer')).includes('Quince'));
    } finally { await ctx.close(); }
  }
});

test('no errors on the pages', () => assert.deepEqual(errors, []));
