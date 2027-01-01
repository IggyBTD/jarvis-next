// Retry, Edit, a copy, /btw, /compact and a chat cut in another window, with the server holding the chats (server/core/chat-edit.js).
// Run alone: node --test tests/browser/so-chat-edit.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5263;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpEKQAAAABJRU5ErkJggg==', 'base64');
let rig; let api; let vite; let browser;
const errors = [];

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  rig.llm.canSee = async () => true;
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

async function open(ui = 'nodes', file = 'index.html') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token, design]) => {
    if (!localStorage.getItem('jarvis.server')) localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token }));
    localStorage.setItem('jarvis.ui', design);
  }, [api.wsUrl, api.uiToken, ui]);
  await page.goto(`http://localhost:${VITE_PORT}/${file}`);
  await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
  return page;
}
const idle = (page) => page.waitForSelector('#dock-stop', { state: 'hidden' });
const lines = (page) => page.$$eval('#chat-output .chat-line.user[data-msg] > .chat-text, #chat-output .chat-line.assistant > .chat-text', (els) => els.map((e) => e.textContent.trim()));
const command = async (page, text) => { await page.fill('#hud-chat-input', text); await page.keyboard.press('Escape'); await page.keyboard.press('Enter'); };
const says = (page, re) => waitFor(async () => re.test(await page.textContent('#chat-output')));
async function say(page, text, reply) {
  rig.model.script({ content: reply });
  await idle(page);
  await page.fill('#hud-chat-input', text);
  await page.keyboard.press('Enter');
  await says(page, new RegExp(reply));
  await idle(page);
}
const chatId = (page) => page.evaluate(() => localStorage.getItem('jarvis.server.conv'));
const stored = async (page) => (rig.conversations.get(await chatId(page))?.messages ?? []).map((m) => m.content);
const asked = () => rig.model.requests.at(-1).body.messages;
const click = async (page, sel) => { await page.locator(sel).last().scrollIntoViewIfNeeded(); await page.locator(sel).last().focus(); await page.keyboard.press('Enter'); };

for (const [ui, file] of [['nodes', 'index.html'], ['classic', 'classic.html']]) {
  test(`${ui}: Retry asks the last message again with its picture, Edit puts it back into the field`, async () => {
    const page = await open(ui, file);
    await command(page, '/new');
    await say(page, 'first thing', 'answer one');
    await page.setInputFiles('#attach-input', { name: 'dot.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForSelector('.file-card');
    await say(page, 'second thing', 'answer two');
    assert.equal(await page.locator('.chat-edit').count(), 2);
    assert.equal(await page.locator('.chat-regen').count(), 1, 'only the newest reply can be asked again');

    const n = rig.model.requests.length;
    rig.model.script({ content: 'answer three' });
    await click(page, '.chat-regen');
    await says(page, /answer three/);
    await idle(page);
    assert.equal(rig.model.requests.length, n + 1);
    const sent = JSON.stringify(asked());
    assert.equal(asked().filter((m) => m.role === 'user' && JSON.stringify(m.content).includes('second thing')).length, 1, 'the model sees it once');
    assert.ok(sent.includes('image_url') && !sent.includes('answer two'));
    assert.deepEqual(await stored(page), ['first thing', 'answer one', 'second thing', 'answer three']);
    assert.deepEqual(await lines(page), ['first thing', 'answer one', 'second thing', 'answer three']);

    await page.fill('#hud-chat-input', 'typed already');
    await click(page, '.chat-edit');
    await waitFor(async () => /^second thing/.test(await page.inputValue('#hud-chat-input')));
    assert.equal(await page.inputValue('#hud-chat-input'), 'second thing\ntyped already', 'what was typed stays');
    await page.waitForSelector('#composer-dock img.file-pic');
    assert.deepEqual(await stored(page), ['first thing', 'answer one']);
    assert.deepEqual(await lines(page), ['first thing', 'answer one']);
    assert.equal(rig.model.requests.length, n + 1, 'nothing was sent');

    // and in a chat opened again
    await page.fill('#hud-chat-input', '');
    await page.reload();
    await page.waitForSelector('.chat-line.assistant .chat-regen');
    assert.equal(await page.locator('.chat-edit').count(), 1);
    await click(page, '.chat-edit');
    await waitFor(async () => await page.inputValue('#hud-chat-input') === 'first thing');
    assert.deepEqual(await stored(page), []);
    await page.context().close();
  });
}

test('/retry and /rewind work; a message said by its number goes back into the field', async () => {
  const page = await open();
  await command(page, '/new');
  await say(page, 'alpha', 'reply alpha');
  await say(page, 'beta', 'reply beta');
  rig.model.script({ content: 'reply beta again' });
  await command(page, '/retry');
  await says(page, /reply beta again/);
  await idle(page);
  assert.deepEqual(await stored(page), ['alpha', 'reply alpha', 'beta', 'reply beta again']);
  await command(page, '/rewind');
  await says(page, /1 {2}alpha/);
  await command(page, '/rewind 2');
  await waitFor(async () => await page.inputValue('#hud-chat-input') === 'beta');
  assert.deepEqual(await stored(page), ['alpha', 'reply alpha']);
  await page.context().close();
});

test('when the server refuses, or is gone, the chat and the field stay as they are and the reason is said', async () => {
  const page = await open();
  await command(page, '/new');
  await say(page, 'keep me', 'kept');
  const busy = rig.orchestrator.isBusy;
  rig.orchestrator.isBusy = () => true;
  try {
    await page.fill('#hud-chat-input', 'draft');
    await click(page, '.chat-edit');
    await says(page, /Could not go back: JARVIS is still answering/);
    assert.equal(await page.inputValue('#hud-chat-input'), 'draft');
    await click(page, '.chat-regen');
    await says(page, /Could not retry: JARVIS is still answering/);
  } finally { rig.orchestrator.isBusy = busy; }
  assert.deepEqual(await stored(page), ['keep me', 'kept']);
  assert.deepEqual(await lines(page), ['keep me', 'kept']);
  // the answer to the request never arrives: the words are kept
  await page.route('**/api/conversations/*/back', (route) => route.abort());
  await click(page, '.chat-edit');
  await says(page, /Could not go back/);
  assert.equal(await page.inputValue('#hud-chat-input'), 'draft');
  assert.deepEqual(await lines(page), ['keep me', 'kept']);
  await page.context().close();
});

test('Duplicate and /branch open a copy; the first chat stays as it was', async () => {
  const page = await open();
  await command(page, '/new');
  await say(page, 'original question', 'original answer');
  const first = await chatId(page);
  await page.locator(`.chat-item[data-id="${first}"]`).click({ button: 'right' });
  await page.locator('#app-menu button', { hasText: 'Duplicate' }).click();
  await waitFor(async () => await chatId(page) !== first);
  await says(page, /original answer/);
  assert.equal(rig.conversations.get(await chatId(page)).title, 'original question (copy)');
  const second = await chatId(page);
  await command(page, '/branch other way');
  await waitFor(async () => await chatId(page) !== second);
  await says(page, /Branched\. You are now in "other way"/);
  await say(page, 'only in the branch', 'branch answer');
  assert.deepEqual(rig.conversations.get(first).messages.map((m) => m.content), ['original question', 'original answer']);
  assert.equal(rig.conversations.get(await chatId(page)).messages.length, 4);
  await page.context().close();
});

test('/btw is answered in its box while a reply is being written, and leaves nothing in the chat', async () => {
  const page = await open();
  await command(page, '/new');
  await say(page, 'the train leaves at 9:14', 'noted');
  rig.model.script({ content: 'a long answer '.repeat(20), chunk: 2, delayMs: 30 }, { content: 'At 9:14.' });
  await page.fill('#hud-chat-input', 'tell me something long');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#dock-stop', { state: 'visible' });
  await command(page, '/btw when does it leave?');
  await page.waitForSelector('.btw-a', { state: 'attached' });
  await waitFor(async () => /At 9:14\./.test(await page.textContent('.btw-a')), { timeout: 20000 });
  await idle(page);
  assert.ok(!JSON.stringify(await stored(page)).includes('when does it leave'));
  await click(page, '.btw-x');
  assert.equal(await page.locator('.chat-line.btw').count(), 0);
  await page.context().close();
});

test('/compact says how many messages became notes, and they stay on screen', async () => {
  const page = await open();
  await command(page, '/new');
  for (let i = 1; i <= 5; i++) await say(page, `question ${i}`, `answer ${i}`);
  rig.model.script({ content: 'NOTES: five questions.' });
  await command(page, '/compact');
  await says(page, /\d+ messages became notes.*still here to read/);
  assert.match(await page.textContent('#chat-output'), /question 1/);
  await page.context().close();
});

test('a chat cut in one window is read again in another that shows it', async () => {
  const one = await open();
  await command(one, '/new');
  await say(one, 'shared first', 'shared one');
  await say(one, 'shared second', 'shared two');
  const two = await open();
  const id = await chatId(one);
  await command(two, `/resume ${id}`);
  await says(two, /shared two/);
  await click(one, '.chat-edit');
  await waitFor(async () => await one.inputValue('#hud-chat-input') === 'shared second');
  await waitFor(async () => !/shared second|shared two/.test(await two.textContent('#chat-output')));
  assert.match(await two.textContent('#chat-output'), /shared one/);
  assert.match(await one.textContent('#chat-output'), /shared one/);
  await click(two, '.chat-edit');
  await waitFor(async () => (await lines(one)).length === 0); // cut to nothing
  assert.deepEqual(errors, []);
  await one.context().close();
  await two.context().close();
});
