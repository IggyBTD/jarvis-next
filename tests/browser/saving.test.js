// Every chat is saved, whatever happens around it: left before the reply, opened again while it is written, a page reload, a connection that
// drops with a message in it, a refusal, a failing model, a server that stops, and local mode. Real Chrome against the fake model and server.
// Run alone: node --test tests/browser/saving.test.js (UI_PAGE=classic.html for the other design)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor as waitFor_ } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5199;
const PAGE = process.env.UI_PAGE ?? 'index.html';
const URL_ = `http://localhost:${VITE_PORT}/${PAGE}`;
const waitFor = (fn, o) => waitFor_(fn, { timeout: 8000, step: 25, ...o });
let rig; let api; let vite; let browser; let page; const errors = [];

async function open(server, { init, arg } = {}) {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  if (init) await p.addInitScript(init, arg);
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
const type = (text, p = page) => p.fill('#hud-chat-input', text);
const press = async (text, p = page) => { await type(text, p); await p.press('#hud-chat-input', 'Enter'); };
const idle = (p = page) => p.waitForSelector('#dock-stop', { state: 'hidden' });
const newChat = async (p = page) => { await p.click('#new-chat'); await p.waitForFunction(() => !document.querySelector('#chat-output .chat-line')); };
const row = (name, p = page) => p.locator('#chat-list .chat-item', { hasText: name });
const openChat = async (name, p = page) => { await waitFor(() => row(name, p).count()); await row(name, p).first().click(); await p.waitForSelector(`#chat-output .chat-line.user:has-text("${name}")`, { timeout: 5000 }); };
const shown = (p = page) => p.locator('#chat-output .chat-line:visible').allInnerTexts();
const says = (text, p = page) => p.waitForSelector(`#chat-output .chat-line:has-text("${text}")`, { timeout: 8000 });
const free = () => waitFor(() => rig.orchestrator.busyIds().length === 0);
const dir = () => path.join(rig.cfg.dataDir, 'conversations');
const files = () => fs.readdirSync(dir()).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir(), f), 'utf8')));
const saved = (text) => files().find((c) => c.messages.some((m) => m.role === 'user' && m.content === text));
const slow = (content) => ({ content, chunk: 5, delayMs: 60 });

test('the button says New, and its name stays New chat', async () => {
  assert.equal((await page.innerText('#new-chat')).trim(), 'New');
  assert.equal(await page.locator('#new-chat').getAttribute('aria-label'), 'New chat');
});

test('left before the first word: on disk and in the list at once, opens again, and the reply lands in it alone', async () => {
  await press('An older chat', page); await idle(); await free();
  await newChat();
  await openChat('An older chat'); // the list of chats has been asked for once: a chat made after it must open too
  await newChat();
  rig.model.script({ content: 'Late but here.', reasoning: 'hm '.repeat(30), chunk: 3, delayMs: 50 });
  await press('Left right after sending');
  await newChat();
  assert.ok(saved('Left right after sending'), 'on disk before the model says a word');
  await waitFor(() => row('Left right after sending').count());
  await openChat('Left right after sending');
  await says('Late but here.');
  await free();
  assert.deepEqual(saved('Left right after sending').messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(saved('An older chat').messages.length, 2, 'nothing landed in the other chat');
});

test('opened again while it is written: the reply is seen growing, whole, and once; a reload too', async () => {
  const words = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ');
  await newChat();
  rig.model.script(slow(words));
  await press('Count slowly');
  await says('w3');
  await newChat();
  await openChat('Count slowly');
  await says('w8');
  assert.equal(await page.isVisible('#dock-stop'), true, 'it is running, so it can be stopped');
  await page.reload();
  await online();
  await says('w14');
  assert.ok(rig.orchestrator.busyIds().length, 'still being written');
  await idle();
  const texts = await shown();
  assert.equal(texts.filter((t) => t.includes('w0 w1')).length, 1);
  assert.ok(texts.some((t) => t.includes('w58 w59')));
  assert.equal(texts.filter((t) => t.includes('Count slowly')).length, 1);
});

test('left during a step and before an approval: opened again it goes on, with each part once', async () => {
  await newChat();
  rig.model.script({ content: 'I will close it now.', toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] }, slow('Closed it, as you asked, and nothing else.'));
  await press('Close notes please');
  await page.waitForSelector('#gate-dialog[open]');
  await page.reload();
  await online();
  await page.waitForSelector('#gate-dialog[open]');
  await says('I will close it now.');
  await page.click('#gate-dialog button:has-text("Approve")');
  await says('Closed it,');
  await idle();
  const texts = await shown();
  assert.equal(texts.filter((t) => t.includes('I will close it now.')).length, 1);
  assert.ok(texts.some((t) => t.includes('Closed it, as you asked, and nothing else.')));
  assert.equal(texts.filter((t) => /stopped/i.test(t)).length, 0);
});

test('two chats at once: each reply in its own', async () => {
  await newChat();
  rig.model.script(slow('alpha alpha alpha alpha alpha'), slow('beta beta beta beta beta'));
  await press('First of two');
  await newChat();
  await press('Second of two');
  await newChat();
  await waitFor(() => row('Second of two').count());
  await free();
  assert.match(saved('First of two').messages.at(-1).content, /^alpha/);
  assert.match(saved('Second of two').messages.at(-1).content, /^beta/);
});

test('a reply that failed, or was stopped, says so when the chat is opened again', async () => {
  await newChat();
  rig.model.script({ status: 400, message: 'broken on purpose' });
  await press('This one fails');
  await newChat();
  await free();
  await openChat('This one fails');
  await says('broken on purpose');
  await newChat();
  rig.model.script(slow('partial '.repeat(40)));
  await press('This one is stopped');
  await says('partial');
  await page.click('#dock-stop');
  await idle();
  await newChat();
  await openChat('This one is stopped');
  await says('partial');
  await says('Stopped');
});

test('a reply keeps its words when it is stopped and when it breaks, on the chat page and on the speech page', async () => {
  const words = async () => ((await page.locator('#chat-output .chat-line.assistant:visible').allInnerTexts()).join(' ').match(/word/g) ?? []).length;
  await newChat();
  rig.model.script(slow('word '.repeat(80)));
  await press('Stopped half way');
  await waitFor(async () => await words() > 8);
  await page.click('#dock-stop');
  await idle();
  assert.ok(await words() > 8);
  await newChat(); await free();
  rig.model.script({ ...slow('word '.repeat(80)), crashAfter: 40 });
  await press('Breaks half way');
  await waitFor(async () => await words() > 4);
  await idle();
  assert.ok(await words() > 4, 'the reason does not take the place of the reply');
  await says('terminated');
  await newChat(); await free();
  await page.evaluate(() => document.querySelector('.mode-btn[data-page="jarvis"]').click());
  await page.waitForFunction(() => document.body.dataset.page === 'jarvis' && !document.body.dataset.sweeping);
  rig.model.script(slow('word '.repeat(80)));
  await page.click('#jm-keys');
  await page.fill('#jm-text', 'Stopped while speaking');
  await page.press('#jm-text', 'Enter');
  const caption = () => page.textContent('#jm-caption');
  await waitFor(async () => /word word word/.test(await caption()));
  await page.click('#jm-stop');
  await page.waitForSelector('#jm-stop', { state: 'hidden' });
  assert.match(await caption(), /word word word/, 'his words stay in the caption');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.body.dataset.page === 'chat' && !document.body.dataset.sweeping);
});

test('a chat begun in a folder is filed there from its first message', async () => {
  const p = await open({ url: api.wsUrl, token: api.uiToken });
  await online(p);
  await p.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:session-op', { detail: { op: 'new', project: 'proj1', mode: 'chat' } })));
  await press('Goes in the folder', p);
  await waitFor(() => saved('Goes in the folder')?.project === 'proj1');
  await p.click('#new-chat');
  await press('Goes nowhere special', p);
  await waitFor(() => saved('Goes nowhere special'));
  assert.equal(saved('Goes nowhere special').project, undefined);
  await free();
  await p.context().close();
});

test('refused because the chat is still answering on another device: the words come back', async () => {
  await newChat();
  await press('Shared with the phone'); await idle(); await free();
  rig.model.script(slow('busy '.repeat(40)));
  const id = saved('Shared with the phone').id;
  await page.evaluate(() => { window.__hold = true; });
  rig.orchestrator.runTurn({ convId: id, text: 'from the phone' });
  await press('from the desktop');
  await waitFor(async () => (await field()) === 'from the desktop');
  assert.ok(!saved('from the desktop'));
  rig.orchestrator.abort(id);
  await free();
  await type('');
});

test('a message lost on the way: back in the box, also after the page was closed, and never sent twice', async () => {
  const p = await open(null);
  let drop = false; let link;
  await p.routeWebSocket(/\/ws$/, (ws) => { link = ws; const server = ws.connectToServer(); ws.onMessage((m) => { if (drop && String(m).includes('chat.send')) return; server.send(m); }); });
  await p.evaluate((s) => localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, ...s })), { url: api.wsUrl, token: api.uiToken });
  await p.reload();
  await online(p);
  drop = true;
  await press('Lost on the way', p);
  await p.waitForTimeout(200);
  await link.close();
  await waitFor(async () => (await field(p)) === 'Lost on the way');
  assert.ok(!saved('Lost on the way'));
  assert.equal((await shown(p)).filter((t) => t.includes('Lost on the way')).length, 0, 'not shown as sent');
  // the same with the chat left, and the page closed before anyone could tell
  await press('Lost and left', p);
  await p.click('#new-chat');
  await p.reload();
  await online(p);
  await waitFor(async () => (await field(p)).includes('Lost and left'));
  drop = false;
  await type('Arrives', p);
  await p.press('#hud-chat-input', 'Enter');
  await p.reload();
  await online(p);
  await waitFor(() => saved('Arrives'));
  await free();
  await p.waitForTimeout(300);
  assert.equal(await field(p), '', 'it arrived: nothing comes back');
  assert.equal(saved('Arrives').messages.filter((m) => m.content === 'Arrives').length, 1);
  await p.context().close();
});

test('a message typed and not sent: no chat, no row, there again on the next New, after a reload and after closing the page', async () => {
  await newChat();
  await idle(); await free();
  const before = files().length;
  await type('Only thinking about it');
  await openChat('An older chat');
  assert.equal(await field(), '');
  await type('unsent in the older one');
  await newChat();
  assert.equal(await field(), 'Only thinking about it');
  await page.reload();
  await online();
  assert.equal(await field(), 'Only thinking about it');
  await page.click('#sidebar [data-page="settings"]');
  await page.click('#new-chat');
  assert.equal(await field(), 'Only thinking about it');
  const again = await page.context().newPage(); // the app closed and opened
  await page.close();
  page = again;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL_);
  await online();
  assert.equal(await field(), 'Only thinking about it');
  assert.equal(files().length, before, 'nothing was made on disk');
  assert.equal(await row('Only thinking').count(), 0);
  await openChat('An older chat');
  assert.equal(await field(), 'unsent in the older one');
  await type('');
  await newChat();
  await page.press('#hud-chat-input', 'Enter');
  await idle(); await free();
  await newChat();
  assert.equal(await field(), '', 'sent: gone');
  assert.equal(files().length, before + 1);
});

test('the connection goes and comes back while a reply is written: all of it is there, once; Stop still works', async () => {
  const link = (what) => page.evaluate(async (w) => (await import('/src/core/server-link.js'))[w](), what);
  await newChat();
  rig.model.script({ content: 'Before the break.', toolCalls: [{ name: 'get_volume', arguments: {} }] }, slow('after '.repeat(30)));
  await press('Cut the line');
  await says('Before the break.');
  await link('disconnect');
  await waitFor(() => rig.events.some((e) => e.type === 'chat.delta' && /after/.test(e.text)));
  await link('connect');
  await says('after after');
  await page.click('#dock-stop');
  await idle();
  const texts = await shown();
  assert.equal(texts.filter((t) => t.includes('Cut the line')).length, 1);
  assert.equal(texts.filter((t) => t.includes('Before the break.')).length, 1);
  assert.equal(texts.filter((t) => t.includes('after after')).length, 1);
  assert.equal(texts.filter((t) => t.trim() === 'Stopped').length, 1);
  await free();
  // over by the time it is back
  rig.model.script(slow('finished without you '.repeat(4)));
  await press('Cut it again');
  await says('finished');
  await link('disconnect');
  await free();
  await link('connect');
  await idle();
  await waitFor(async () => (await shown()).filter((t) => t.includes('finished without you '.repeat(4).trim())).length === 1);
});

test('the server is away: the list of chats stays', async () => {
  await newChat();
  const n = await page.locator('#chat-list .chat-item').count();
  assert.ok(n > 3);
  const port = Number(new URL(api.url).port);
  await api.close();
  await page.waitForSelector('#target-switch[data-link="off"], #model-chip[data-loaded="no"]');
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:sessions-changed')));
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('#chat-list .chat-item').count(), n);
  api = await startApi(rig, { port });
  await online();
});

test('more chats than the list shows: it says how many there are and shows them all', async () => {
  for (let i = 0; i < 62; i += 1) rig.conversations.addUser(rig.conversations.ensure(`c-many${i}`), { text: `Many ${i}` });
  const total = files().length;
  await page.locator('#chat-list .folder-all', { hasText: `View all ${total}` }).click();
  await waitFor(async () => (await page.locator('#chat-list .chat-item').count()) === total);
  await page.locator('#chat-list .folder-all', { hasText: 'Show less' }).click();
  await waitFor(async () => (await page.locator('#chat-list .chat-item').count()) < total);
});

// Local mode: the window keeps its chats itself, through the desktop app. The stub stands in for it.
const STORE = () => {
  const all = JSON.parse(localStorage.getItem('test.sessions') ?? '{}');
  window.__TAURI_INTERNALS__ = { transformCallback: () => 0, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, invoke: async (cmd, a) => {
    if (cmd === 'session_save') { all[a.id] = { meta: a.meta, history: a.history }; localStorage.setItem('test.sessions', JSON.stringify(all)); return null; }
    if (cmd === 'session_list') return Object.values(all).map((s) => JSON.parse(s.meta));
    if (cmd === 'session_load') return all[a.id].history;
    throw new Error('not in this stub');
  } };
};
test('local mode: saved as it is sent, also when the model never answers, fails, or the chat is left at once', async () => {
  const p = await open(null, { init: STORE });
  let mode = 'hang';
  await p.route('http://localhost:1234/**', (r) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (!/completions/.test(r.request().url())) return r.fulfill({ headers, json: { models: [{ type: 'llm', key: 'ternary-bonsai-2.5-27b', loaded_instances: [{ id: 'one', config: { context_length: 32768 } }] }] } });
    if (mode === 'hang') return undefined;
    if (mode === 'fail') return r.fulfill({ status: 500, headers, json: { error: { message: 'no' } } });
    return r.fulfill({ headers, contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content: 'Quick answer.' } }] })}\n\ndata: [DONE]\n\n` });
  });
  const kept = () => p.evaluate(() => Object.values(JSON.parse(localStorage.getItem('test.sessions') ?? '{}')).map((s) => JSON.parse(s.history).map((m) => `${m.role}: ${m.content}`)));
  await press('Local and hanging', p);
  await waitFor(async () => (await kept()).some((h) => h[0] === 'user: Local and hanging'));
  await p.reload(); // closed while it waits
  await waitFor(() => row('Local and hanging', p).count());
  mode = 'fail';
  await press('Local and failing', p);
  await p.waitForSelector('#chat-output .chat-line.error');
  await p.click('#new-chat');
  await openChat('Local and failing', p);
  mode = 'ok';
  await p.click('#new-chat');
  await p.waitForFunction(() => !document.querySelector('#chat-output .chat-line'));
  await press('Local and quick', p);
  await p.evaluate(() => new Promise((ok) => { const t = setInterval(() => { if (document.getElementById('dock-stop').hidden && document.querySelector('#chat-output .chat-line.assistant')?.textContent.includes('Quick answer.')) { clearInterval(t); document.getElementById('new-chat').click(); ok(); } }, 1); }));
  await waitFor(async () => (await kept()).some((h) => h.join('|') === 'user: Local and quick|assistant: Quick answer.'));
  await p.context().close();
});

test('no script errors', () => { assert.deepEqual(errors.filter((e) => !/transformCallback|not in this stub/.test(e)), []); });
