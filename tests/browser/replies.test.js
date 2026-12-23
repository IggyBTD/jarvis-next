// The row under a message (Copy, Retry, Edit, the time and the numbers), the code box and the input card, in both designs; and that Edit and
// Retry exist only in local mode, where this window holds the conversation. Run alone: node --test tests/browser/replies.test.js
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

async function open(ui, { server }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  await page.addInitScript(([url, token, enabled, design]) => {
    if (!localStorage.getItem('jarvis.server')) localStorage.setItem('jarvis.server', JSON.stringify({ enabled, url, token }));
    localStorage.setItem('jarvis.ui', design);
  }, [api.wsUrl, api.uiToken, server, ui]);
  return page;
}

for (const [ui, file] of [['nodes', 'index.html'], ['classic', 'classic.html']]) {
  test(`${ui}, server on: one row under a reply, no Edit or Retry anywhere, also in a chat opened again`, async () => {
    const page = await open(ui, { server: true });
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

    // no Edit, no Retry: buttons, right-click, slash commands
    const none = async () => {
      assert.equal(await page.locator('.chat-edit, .chat-regen').count(), 0);
      assert.ok(!(await menuItems(page, '.chat-line.assistant .chat-text')).includes('Regenerate answer'));
      assert.ok(!(await menuItems(page, '.chat-line.user .chat-text')).includes('Edit and resend'));
    };
    await none();
    for (const cmd of ['/retry', '/rewind 1']) {
      await page.fill('#hud-chat-input', cmd);
      await page.keyboard.press('Escape'); // the "/" menu
      await page.keyboard.press('Enter');
      await waitFor(async () => /needs local mode/.test(await page.locator('.chat-line.system').last().textContent().catch(() => '')));
      assert.equal(await page.locator('.chat-line.assistant').count(), 2, `${cmd} changed nothing`);
      await page.evaluate(() => document.querySelectorAll('.chat-line.system').forEach((l) => l.remove()));
    }
    await page.reload();
    await page.waitForSelector('.chat-line.assistant .chat-copy');
    await none();
    await page.context().close();
  });
}

test('local mode: Edit and Retry work, also after the server was switched off with a chat on screen, and in a chat opened again', async () => {
  const page = await open('nodes', { server: false });
  const asked = []; // the user messages of every request: what the model really saw
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  await page.route('http://localhost:1234/**', (route) => {
    const url = route.request().url();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.endsWith('/api/v1/models')) { const m = (key) => ({ key, type: 'llm', max_context_length: 40960, loaded_instances: [{ id: key, config: { context_length: 40960 } }] }); return route.fulfill({ headers: cors, json: { models: ['ternary-bonsai-2.5-27b', 'qwen/qwen3-14b'].map(m) } }); }
    if (!url.endsWith('/v1/chat/completions')) return route.fulfill({ headers: cors, json: {} });
    const users = JSON.parse(route.request().postData()).messages.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text ?? '').join('')));
    asked.push(users);
    return route.fulfill({ headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: `data: ${JSON.stringify({ choices: [{ delta: { content: `answer ${asked.length}` } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } })}\n\ndata: [DONE]\n\n` });
  });
  await page.addInitScript(() => { // the desktop backend, only what saving a chat needs
    const saved = {};
    window.__TAURI_INTERNALS__ = { transformCallback: () => 0, invoke: async (cmd, a) => {
      if (cmd === 'session_save') { saved[a.id] = { meta: JSON.parse(a.meta), history: a.history }; return null; }
      if (cmd === 'session_list') return Object.values(saved).map((s) => s.meta);
      if (cmd === 'session_load') return saved[a.id].history;
      if (cmd === 'agent_rules_read') return '{}';
      if (cmd === 'memory_search') return { results: [] };
      if (cmd === 'skills_list' || cmd === 'instinct_top') return [];
      throw new Error(`not here: ${cmd}`);
    } };
  });
  await page.goto(`http://localhost:${VITE_PORT}/index.html`);
  await page.waitForSelector('#hud-chat-input');
  const send = async (text) => { const n = asked.length; await page.fill('#hud-chat-input', text); await page.keyboard.press('Enter'); await waitFor(() => asked.length > n); await waitFor(async () => await page.locator('.chat-line.assistant > .chat-meta').count() >= 1); await idle(page); };
  await send('one');
  await send('two');
  assert.equal(await page.locator('.chat-edit').count(), 2);
  assert.equal(await page.locator('.chat-regen').count(), 1, 'only the newest reply can be asked again');
  assert.match(await page.locator('.chat-stats').last().textContent(), /\d+ tokens/);

  await page.locator('.chat-regen').click();
  await waitFor(() => asked.length === 3);
  await idle(page);
  assert.equal(asked[2].filter((t) => /two/.test(t)).length, 1, 'the old question is gone: the model sees it once');

  const menu = await menuItems(page, '.chat-line.assistant .chat-text');
  assert.ok(menu.includes('Regenerate answer'), menu.join());

  const editLast = async () => {
    await page.locator('.chat-line.user').last().hover();
    await page.locator('.chat-edit').last().click();
    await waitFor(async () => await page.inputValue('#hud-chat-input') !== '');
  };
  await editLast();
  assert.equal(await page.inputValue('#hud-chat-input'), 'two');
  await send('two, again');
  assert.equal(asked.at(-1).length, 2);
  assert.match(asked.at(-1)[1], /two, again/);

  // opened again from the saved chats
  await page.waitForTimeout(700); // the save waits 400 ms
  for (const cmd of ['/clear', '/resume 1']) { await page.fill('#hud-chat-input', cmd); await page.keyboard.press('Escape'); await page.keyboard.press('Enter'); await page.waitForTimeout(400); }
  await waitFor(async () => await page.locator('.chat-line.user .chat-edit').count() === 2);
  const mine = await menuItems(page, '.chat-line.user:has(.chat-edit) .chat-text');
  assert.ok(mine.includes('Edit and resend'), mine.join());

  // the switch in Settings: the buttons go with the server on and come back with it off
  const enable = (on) => page.evaluate(async (v) => (await import('/src/core/server-link.js')).saveSettings({ enabled: v }), on);
  await enable(true);
  assert.equal(await page.locator('.chat-edit, .chat-regen').count(), 0);
  await enable(false);
  assert.equal(await page.locator('.chat-edit').count(), 2);
  await editLast();
  assert.equal(await page.inputValue('#hud-chat-input'), 'two, again');
  await page.context().close();
});
