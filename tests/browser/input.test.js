// The message field: drafts and files that stay with their chat, paste and drop, the line that says the server is gone, Esc and
// Ctrl+Shift+O. Real Chrome against the fake model and server. Run alone: node --test tests/browser/input.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5191;
const PAGE = process.env.UI_PAGE ?? 'index.html';
const URL_ = `http://localhost:${VITE_PORT}/${PAGE}`;
let rig; let api; let vite; let browser; let page; const errors = [];

// server: null is local mode. The settings are only written when there are none, so a test may change them and reload.
async function open(server, { init } = {}) {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  if (init) await p.addInitScript(init);
  await p.addInitScript(([s, ui]) => {
    if (localStorage.getItem('jarvis.ui')) return;
    localStorage.setItem('jarvis.ui', ui);
    localStorage.setItem('jarvis.theme', 'dark');
    if (s) localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, ...s }));
  }, [server, PAGE === 'classic.html' ? 'classic' : 'nodes']);
  await p.goto(URL_);
  await p.waitForSelector('#send-btn');
  return p;
}
before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  rig.model.native.loaded.set('ternary-bonsai-2.5-27b', 98304);
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await open({ url: api.wsUrl, token: api.uiToken });
  await online();
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const online = (p = page) => p.waitForSelector('#target-switch[data-link="on"]', { timeout: 30000 });
const field = (p = page) => p.inputValue('#hud-chat-input');
const fieldIs = (text, p = page) => waitFor(async () => (await field(p)) === text);
const type = (text, p = page) => p.fill('#hud-chat-input', text);
const idle = () => page.waitForSelector('#dock-stop', { state: 'hidden' });
const send = async (text, ...script) => { await idle(); rig.model.script(...script); await type(text); await page.press('#hud-chat-input', 'Enter'); };
const chips = (p = page) => p.locator('#attach-row .attach-chip');
const drafts = (p = page) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('jarvis.draft.')).sort());
const newChat = (p = page) => p.click('#new-chat');
const openChat = async (name) => {
  await page.locator('#chat-list .chat-item', { hasText: name }).first().click();
  await page.waitForSelector(`#chat-output .chat-line.user:has-text("${name}")`); // open, not only clicked: a paste before that belongs to the chat still on screen
};
// what a paste or a drop hands the page
const transfer = (p, files, text = '') => p.evaluateHandle(([list, t]) => {
  const d = new DataTransfer();
  for (const f of list) d.items.add(new File([f.body ?? 'x'], f.name, { type: f.type ?? '' }));
  if (t) d.setData('text/plain', t);
  return d;
}, [files, text]);
const paste = async (files, text) => page.evaluate((d) => !document.getElementById('hud-chat-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })), await transfer(page, files, text));

test('a new install keeps the id of its first conversation', async () => {
  const id = await page.evaluate(() => localStorage.getItem('jarvis.server.conv'));
  assert.match(id, /^c-/);
  await page.reload();
  await online();
  assert.equal(await page.evaluate(() => localStorage.getItem('jarvis.server.conv')), id);
});

test('a draft stays with its chat over New chat, another chat, Code and a reload, and goes when it is sent', async () => {
  await send('First chat about birds', { content: 'Birds.' });
  await idle();
  await page.waitForSelector('#chat-list .chat-item');
  await type('birds draft');
  await newChat();
  await fieldIs('');
  await type('new chat draft');
  await openChat('birds');
  await fieldIs('birds draft');
  await page.click('.mode-btn[data-page="code"]');
  await fieldIs('');
  await type('code draft');
  await page.click('.mode-btn[data-page="chat"]');
  await fieldIs('new chat draft');
  await page.reload();
  await fieldIs('new chat draft');
  await online();
  assert.equal(await field(), 'new chat draft');
  await openChat('birds');
  await fieldIs('birds draft');
  await page.waitForSelector('#chat-output .chat-line.user');
  await page.reload();
  await online();
  await page.waitForSelector('#chat-output .chat-line.user');
  assert.equal(await field(), 'birds draft');
  assert.equal(await page.locator('#chat-output .chat-line', { hasText: '/resume' }).count(), 0);
  rig.model.script({ content: 'Sent.' });
  await page.press('#hud-chat-input', 'Enter');
  await fieldIs('');
  await page.waitForSelector('#chat-output .chat-line.assistant:has-text("Sent.")');
  assert.deepEqual(await drafts(), ['jarvis.draft.new-chat', 'jarvis.draft.new-code']);
  // a new chat that gets its first message leaves nothing behind for the next new chat; its later text is its own
  await newChat();
  await fieldIs('new chat draft');
  rig.model.script({ content: 'Fish.' });
  await page.press('#hud-chat-input', 'Enter');
  await idle();
  await type('fish draft');
  await newChat();
  await fieldIs('');
  await openChat('new chat draft');
  await fieldIs('fish draft');
  await type('');
});

test('a slash command typed by hand still works', async () => {
  await type('/keys');
  await page.press('#hud-chat-input', 'Escape'); // closes the command list
  await page.press('#hud-chat-input', 'Enter');
  await page.waitForSelector('#chat-output .chat-line.system:has-text("Start a new chat")');
  assert.equal(await field(), '');
});

test('files stay with their chat and are never sent in another one', async () => {
  await openChat('birds');
  assert.equal(await paste([{ name: 'birds.txt', body: 'a list of birds' }]), true);
  await waitFor(async () => (await chips().count()) === 1);
  await newChat();
  await waitFor(async () => (await chips().count()) === 0);
  await send('no file here', { content: 'Right.' });
  await idle();
  assert.ok(!JSON.stringify(rig.model.requests.at(-1).body.messages).includes('a list of birds'));
  await openChat('birds');
  await waitFor(async () => (await chips().count()) === 1);
  await send('here it is', { content: 'Got it.' });
  await idle();
  assert.ok(JSON.stringify(rig.model.requests.at(-1).body.messages).includes('a list of birds'));
  assert.equal(await chips().count(), 0);
});

test('paste: a picture and copied files are attached, text wins, what cannot be read says so', async () => {
  await newChat();
  assert.equal(await paste([{ name: 'image.png', type: 'image/png' }]), true);
  assert.equal(await paste([{ name: 'cells.png', type: 'image/png' }], 'a\tb'), false, 'a clipboard with text and a picture is a text paste');
  assert.equal(await paste([{ name: 'notes.txt', body: 'hi' }], 'notes.txt'), true, 'the name of a copied file is not text');
  assert.equal(await paste([], 'plain'), false);
  await waitFor(async () => (await chips().count()) === 2);
  assert.equal(await paste([{ name: 'old.doc' }]), true);
  await page.waitForSelector('.attach-chip.error:has-text("old Office format")');
  while (await chips().count()) await chips().first().click();
});

test('drop: a note over the conversation while files are dragged, attached on drop, refused elsewhere', async () => {
  const fire = async (type_, sel, d) => page.evaluate(([t, s, dt]) => { const e = new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }); document.querySelector(s).dispatchEvent(e); return e.defaultPrevented; }, [type_, sel, d]);
  const hint = () => page.evaluate(() => getComputedStyle(document.getElementById('drop-hint')).visibility === 'visible');
  const d = await transfer(page, [{ name: 'dropped.txt', body: 'dropped' }]);
  assert.equal(await fire('dragover', '#composer-card', d), true);
  await waitFor(hint);
  assert.equal(await fire('dragover', '#sidebar', d), true, 'refused, so the webview does not open the file');
  await waitFor(async () => !(await hint()));
  assert.equal(await fire('drop', '#sidebar', d), true);
  assert.equal(await chips().count(), 0);
  await fire('dragover', '#chat-stack', d);
  assert.equal(await fire('drop', '#chat-stack', d), true);
  await waitFor(async () => (await chips().count()) === 1);
  await waitFor(async () => !(await hint()));
  // text and things dragged inside the page are none of its business
  const text = await transfer(page, [], 'words');
  assert.equal(await fire('dragover', '#composer-card', text), false);
  await page.evaluate(() => document.dispatchEvent(new DragEvent('dragstart')));
  assert.equal(await fire('dragover', '#chat-stack', d), false);
  await page.evaluate(() => document.dispatchEvent(new DragEvent('dragend')));
  await chips().first().click();
});

test('Ctrl+Shift+O starts a new chat, also from another page', async () => {
  await openChat('birds');
  await page.waitForSelector('#chat-output .chat-line.user');
  await page.click('#sidebar [data-page="settings"]');
  await page.keyboard.press('Control+Shift+O');
  await page.waitForFunction(() => document.body.dataset.page === 'chat' && !document.querySelector('#chat-output .chat-line'));
});

test('Esc stops the running reply, but a menu or another field takes it first', async () => {
  const stopped = () => page.locator('#chat-output .chat-line.system', { hasText: 'Stopped' }).count();
  await send('a long story', { content: 'word '.repeat(400), chunk: 5, delayMs: 60 });
  await page.waitForSelector('#dock-stop:not([hidden])');
  await page.waitForSelector('#chat-output .chat-line.assistant:has-text("word")');
  for (const menu of ['#dock-attach', '#effort-chip']) {
    await page.click(menu);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#composer-dock [role="menu"]:not([hidden])', { state: 'detached' });
  }
  await type('/ke');
  await page.waitForSelector('#command-palette:not([hidden])');
  await page.press('#hud-chat-input', 'Escape');
  await type('');
  await page.keyboard.press('Control+l');
  await page.waitForSelector('#latex-chip:not([hidden])');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+l');
  await page.waitForTimeout(150);
  assert.equal(await page.isVisible('#dock-stop'), true, 'still running');
  assert.equal(await stopped(), 0);
  await page.focus('#hud-chat-input');
  await page.keyboard.press('Escape');
  await waitFor(async () => (await stopped()) === 1);
  await idle();
});

test('Esc while an approval waits says no to it and leaves the run going', async () => {
  await newChat();
  await send('close notes', { toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] }, { content: 'I left it open.' });
  await page.waitForSelector('#gate-dialog[open]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#chat-output .chat-line.assistant:has-text("I left it open.")');
  assert.equal(rig.pc.calls.filter((c) => c.name === 'close_app' && !c.dryRun).length, 0);
  assert.equal(await page.locator('#chat-output .chat-line.system', { hasText: 'Stopped' }).count(), 0);
});

test('the server goes: one line above the card, the text stays, nothing stacks up, and all of it goes when it is back', async () => {
  const port = Number(new URL(api.url).port);
  await newChat();
  await type('are you there');
  await api.close();
  await page.waitForSelector('#model-chip[data-loaded="no"]');
  assert.equal(await page.textContent('#link-banner'), '', 'not in the first two seconds');
  await page.waitForSelector('#link-banner:has-text("JARVIS server is offline. Trying to reconnect.")', { timeout: 10000 });
  assert.equal(await page.getAttribute('#link-banner', 'role'), 'status');
  assert.match(await page.textContent('#greet-sub'), /^Not connected/);
  for (let i = 0; i < 3; i += 1) await page.press('#hud-chat-input', 'Enter');
  await page.waitForSelector('#link-banner:has-text("Your message was not sent.")');
  assert.equal(await field(), 'are you there');
  assert.equal(await page.locator('#chat-output .chat-line').count(), 0);
  const [b, c] = await page.evaluate(() => ['link-banner', 'composer-card'].map((id) => document.getElementById(id).getBoundingClientRect().toJSON()));
  assert.ok(b.bottom <= c.top && c.top - b.bottom <= 16 && Math.abs(b.width - c.width) < 1, 'directly above the card');
  await page.waitForTimeout(6000); // a few failed tries later it is still offline, not a wrong token
  assert.match(await page.textContent('#link-banner'), /offline/);
  api = await startApi(rig, { port });
  await page.click('#link-banner button');
  await online();
  await waitFor(async () => (await page.textContent('#link-banner')) === '');
  assert.match(await page.textContent('#greet-sub'), /^Talking to JARVIS/);
  assert.equal(await page.getAttribute('#model-chip', 'data-loaded'), 'yes');
  assert.equal(await field(), 'are you there');
  await type('');
});

test('a wrong token has its own words and leads to Settings', async () => {
  const p = await open({ url: api.wsUrl, token: 'x'.repeat(64) });
  await p.waitForSelector('#link-banner:has-text("did not accept this window\'s token")', { timeout: 15000 });
  await p.click('#link-banner button');
  assert.equal(await p.evaluate(() => document.body.dataset.page), 'settings');
  await p.context().close();
});

test('local mode: no line about a server, a new chat\'s draft survives a reload, Esc is Deny for the floating request on the Code page and leaves the card in the chat alone', async () => {
  const p = await open(null);
  await type('local draft', p);
  await p.reload();
  await fieldIs('local draft', p);
  await newChat(p);
  assert.equal(await field(p), 'local draft', 'still the same unsent chat');
  await p.click('.mode-btn[data-page="code"]');
  await fieldIs('', p);
  await p.waitForTimeout(2300);
  assert.equal(await p.textContent('#link-banner'), '');
  // a small fake LM Studio: the first answer asks for a command that needs approval
  let asked = 0;
  const sse = (delta, first) => `${first ? `data: ${JSON.stringify({ choices: [{ delta: first }] })}\n\n` : ''}data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`;
  await p.route('http://localhost:1234/**', (r) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (!/completions/.test(r.request().url())) return r.fulfill({ headers, json: { models: [{ type: 'llm', key: 'ternary-bonsai-2.5-27b', loaded_instances: [{ id: 'one', config: { context_length: 32768 } }] }] } });
    asked += 1;
    return r.fulfill({ headers, contentType: 'text/event-stream', body: asked === 1 ? sse({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'run_command', arguments: '{"command":"rm -rf build"}' } }] }) : sse({ content: 'I left it.' }, { reasoning_content: 'They said no.' }) });
  });
  for (const pg of ['code', 'chat']) {
    asked = 0;
    await p.click(`.mode-btn[data-page="${pg}"]`);
    if (pg === 'chat') await newChat(p);
    await type('clean up', p);
    await p.press('#hud-chat-input', 'Enter');
    await p.waitForSelector('.tool-card.approval button:has-text("Deny")');
    await p.focus('#hud-chat-input');
    await p.keyboard.press('Escape');
    if (pg === 'chat') {
      await p.waitForTimeout(200);
      assert.equal(await p.isVisible('#dock-stop'), true, 'still running');
      assert.equal(asked, 1, 'not answered');
      await p.locator('#chat-output button:has-text("Deny")').last().click();
    } else assert.equal(await p.locator('#chat-output .tool-card.approval.approved').count(), 0, 'never a yes');
    await p.waitForSelector('#chat-output .chat-line.assistant:has-text("I left it.")');
    await p.waitForSelector('#dock-stop', { state: 'hidden' });
    assert.match(await p.locator('#chat-output > :last-child').textContent(), /I left it\./, 'the answer is the last thing, nothing comes after it');
  }
  await p.context().close();
});

test('with storage blocked the page works and a draft lasts until the window closes', async () => {
  const p = await open(null, { init: () => { for (const f of ['setItem', 'getItem', 'removeItem']) Storage.prototype[f] = () => { throw new DOMException('blocked', 'SecurityError'); }; } }).catch((e) => e);
  assert.ok(!(p instanceof Error), String(p));
  await type('kept', p);
  await p.click('.mode-btn[data-page="code"]');
  await fieldIs('', p);
  await p.click('.mode-btn[data-page="chat"]');
  await fieldIs('kept', p);
  await p.context().close();
});

test('no script errors', () => { assert.deepEqual(errors.filter((e) => !/transformCallback|blocked/.test(e)), []); });
