// The Memory page, a private chat and the follow-up in the greeting (docs/memory-design.md), in both designs and on the phone. Real Chrome
// against the fake model and the server's own memory. Run alone: node --test tests/browser/memory-page.test.js (UI_PAGE=classic.html)
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor as waitFor_ } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { bookOf } from './memory-data.js';

const PORT = 5311;
const PAGE = process.env.UI_PAGE ?? 'index.html';
const PHONE = PAGE === 'classic.html' ? 'mobile-classic.html' : 'mobile.html';
const waitFor = (fn, o) => waitFor_(fn, { timeout: 8000, step: 25, ...o });
let rig; let api; let vite; let browser; let page; const errors = [];

const sentBy = new Map(); // page -> what it sent on the socket
function watch(p) {
  p.on('pageerror', (e) => errors.push(e.message));
  sentBy.set(p, []);
  p.on('websocket', (ws) => ws.on('framesent', ({ payload }) => { if (typeof payload === 'string') sentBy.get(p).push(JSON.parse(payload)); }));
}
const sends = (p = page) => sentBy.get(p).filter((m) => m.type === 'chat.send');
async function openDesk({ route } = {}) {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  watch(p);
  await p.addInitScript(([server, ui]) => {
    if (localStorage.getItem('jarvis.ui')) return;
    localStorage.setItem('jarvis.ui', ui);
    localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, ...server }));
  }, [{ url: api.wsUrl, token: api.uiToken }, PAGE === 'classic.html' ? 'classic' : 'nodes']);
  if (route) await route(p);
  await p.goto(`http://localhost:${PORT}/${PAGE}`);
  await online(p);
  return p;
}
async function openPhone() {
  const p = await (await browser.newContext({ ...devices['iPhone 15'] })).newPage();
  watch(p);
  await p.goto(`http://localhost:${PORT}/${PHONE}#token=${api.uiToken}`);
  await p.waitForSelector('#m-app[data-state="online"]', { timeout: 30000 });
  return p;
}
before(async () => {
  rig = await makeRig({ enableAll: true, memory: true, announce: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${PORT}`); } });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'error' });
  await vite.listen();
  const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
  browser = await chromium.launch({ channel: 'chrome', headless: true, args }).catch(() => chromium.launch({ headless: true, args }));
  page = await openDesk();
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });
beforeEach(() => rig.mind.store.clear());

const online = (p = page) => p.waitForSelector('#target-switch[data-link="on"]', { timeout: 30000 });
const store = () => rig.mind.store;
const fact = (text, o = {}) => { const i = store().put({ kind: 'fact', by: 'user', text, ...o }); assert.ok(i.id, JSON.stringify(i)); return i; };
const goto = async (name, p = page) => { await p.evaluate((n) => document.querySelector(`#sidebar .nav-group [data-page="${n}"]`).click(), name); };
const book = async (p = page) => { await goto('artifacts', p); await goto('memory', p); await p.waitForSelector('#page-memory .mem-sec'); };
const entry = (text, p = page) => p.locator('.mem-item', { hasText: text });
const openEntry = async (text, p = page) => { await entry(text, p).locator('summary').click(); await entry(text, p).locator('.mem-more').waitFor(); };
const act = (text, name, p = page) => entry(text, p).getByRole('button', { name, exact: true }).click();
const newChat = async (p = page) => { await p.click('#new-chat'); await p.waitForFunction(() => !document.querySelector('#chat-output .chat-line')); };
const say = async (text, p = page) => { await p.fill('#hud-chat-input', text); await p.press('#hud-chat-input', 'Enter'); await p.waitForSelector('#dock-stop', { state: 'hidden' }); await p.waitForSelector('#chat-output .chat-line.assistant'); };

test('the first day: it says honestly when he learns, and has the switches but nothing to forget', async () => {
  await book();
  const words = await page.innerText('#page-memory');
  assert.match(words, /Nothing is written here yet/i);
  assert.match(words, /quiet for ten minutes/);
  assert.equal(await page.locator('.mem-search').isVisible(), false);
  assert.equal(await page.locator('[data-key="forget"]').count(), 0);
  await page.click('#mem-learn');
  await waitFor(() => store().settings().learn === false);
  await book();
  assert.match(await page.innerText('#page-memory'), /Learning is off/);
  await page.click('#mem-learn');
  await waitFor(() => store().settings().learn === true);
});

test('an entry: added by hand, edited in place, pinned, kept quiet, all from the keyboard where it matters', async () => {
  await book();
  await page.click('.mem-head .av-btn');
  await page.keyboard.type('Has a rowing machine in the shed.');
  await page.keyboard.press('Enter');
  await entry('rowing machine').waitFor();
  assert.equal(store().items()[0].by, 'user');
  await entry('rowing machine').locator('summary').focus();
  await page.keyboard.press('Enter');
  await entry('rowing machine').locator('.mem-more').waitFor();
  assert.match(await entry('rowing machine').innerText(), /written down yourself/);
  await act('rowing machine', 'Edit');
  await page.keyboard.type(' It squeaks.');
  await page.keyboard.press('Escape');
  assert.equal(store().items()[0].text, 'Has a rowing machine in the shed.', 'Esc keeps the old words');
  assert.ok(await page.evaluate(() => document.activeElement.matches('summary')), 'the focus is back on the entry');
  await act('rowing machine', 'Edit');
  await page.keyboard.type(' It squeaks.');
  await page.keyboard.press('Enter');
  await entry('It squeaks.').waitFor();
  assert.match(store().items()[0].text, /It squeaks\./);
  await act('It squeaks.', 'Pin');
  await waitFor(() => store().items()[0].pinned === true);
  await act('It squeaks.', 'Do not bring it up');
  await waitFor(() => store().items()[0].sensitive === true);
  await waitFor(async () => /he does not bring it up/.test(await entry('It squeaks.').innerText()));
});

test('deleting can be taken back, and is only sent when it was not; leaving the page sends it at once', async () => {
  fact('Collects lighthouse postcards.');
  await book();
  await openEntry('lighthouse');
  await act('lighthouse', 'Delete');
  await page.waitForSelector('.mem-undo');
  assert.equal(store().items().length, 1, 'the server has not been told yet');
  await page.keyboard.press('Enter'); // the focus is on Undo
  await entry('lighthouse').waitFor();
  await openEntry('lighthouse');
  await act('lighthouse', 'Delete');
  await goto('artifacts');
  await waitFor(() => store().items().length === 0);
});

test('where it comes from: the quote, the chat while it exists, and how it was before', async () => {
  await newChat();
  await say('Handball moved to Tuesday');
  const conv = rig.conversations.list()[0].id;
  const i = fact('Plays handball on Mondays.', { by: 'jarvis', sources: [{ convId: conv, ts: new Date().toISOString(), quote: 'Handball moved to Tuesday' }] });
  store().change(i.id, { text: 'Plays handball on Tuesdays.' }, { by: 'jarvis' });
  await book();
  await openEntry('Plays handball');
  const words = await entry('Plays handball').innerText();
  assert.match(words, /Handball moved to Tuesday/);
  assert.match(words, /Before[\s\S]*Plays handball on Mondays/);
  await act('Plays handball', 'Open the chat');
  await page.waitForSelector('#chat-output .chat-line.user:has-text("Handball moved")');
});

test('the whole book: its parts in order, guesses apart, faded ones folded, search over all of it, a line of the story leads to its entries', async () => {
  const p = await openDesk({ route: (q) => q.route(/\/api\/memory$/, (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, json: bookOf({ many: 800 }) })) });
  const t0 = Date.now();
  await book(p);
  assert.ok(Date.now() - t0 < 1500, 'hundreds of entries open quickly');
  assert.deepEqual(await p.locator('.mem-sec > h2').allInnerTexts(), ['Who you are', 'Now', 'How you like things done', 'People', 'Coming up', 'What he knows', 'Diary', 'Faded', 'Settings']);
  assert.ok(await p.locator('.mem-item').count() < 100, 'only the beginning of each list is built');
  assert.equal(await entry('ukulele', p).isVisible(), false);
  await p.fill('.mem-search', 'UKULELE');
  await entry('ukulele', p).waitFor();
  assert.match(await entry('ukulele', p).innerText(), /faded/);
  await p.fill('.mem-search', 'landlord'); // only in the diary
  await entry('Letter for the room', p).waitFor();
  await p.fill('.mem-search', 'zebra');
  await p.waitForSelector('.mem-found:has-text("Nothing found")');
  await p.press('.mem-search', 'Escape');
  await p.click('.mem-story a >> text=Marieke is waiting');
  await p.waitForSelector('.mem-found:has-text("rests on")');
  assert.equal(await p.locator('.mem-item').count(), 2);
  await p.keyboard.press('Enter'); // the way back has the focus
  await p.waitForSelector('.mem-sec:has-text("Who you are")');
  const all = p.locator('[data-key="all:fact"]');
  await all.click();
  assert.ok(await p.locator('.mem-item').count() > 200);
  await p.context().close();
});

test('forget everything asks three times, says what each step means, and only the typed word does it', async () => {
  fact('Collects lighthouse postcards.');
  store().put({ kind: 'person', by: 'user', text: 'Older sister, reads law.', people: ['Marieke'] });
  await book();
  await page.click('[data-key="forget"]');
  assert.match(await page.innerText('#ask-dialog'), /1 thing he knows and 1 entry about people[\s\S]*Step 1 of 3/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel');
  await page.keyboard.press('Escape');
  assert.equal(store().items().length, 2);
  const next = async (title) => { await page.click('#ask-dialog .danger'); await page.waitForSelector(`#ask-dialog h2:text-is("${title}")`); };
  await page.click('[data-key="forget"]');
  await next('Unread chats are forgotten too');
  assert.match(await page.innerText('#ask-dialog'), /not learned from yet[\s\S]*Step 2 of 3/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#ask-dialog', { state: 'detached', timeout: 3000 });
  assert.equal(store().items().length, 2, 'left at the second step: nothing is gone');
  await page.click('[data-key="forget"]');
  await next('Unread chats are forgotten too');
  await next('This cannot be undone');
  assert.equal(await page.isDisabled('#ask-dialog .danger'), true);
  await page.fill('#ask-dialog input', 'yes');
  await page.keyboard.press('Enter');
  assert.equal(await page.isDisabled('#ask-dialog .danger'), true);
  assert.equal(store().items().length, 2, 'another word does nothing');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/forget-3.png` });
  await page.fill('#ask-dialog input', 'forget');
  await page.keyboard.press('Enter');
  await waitFor(() => store().items().length === 0);
  await page.waitForSelector('#page-memory:has-text("Nothing is written here yet")');
});

test('a change made elsewhere shows by itself, and never under an edit', async () => {
  const i = fact('Collects lighthouse postcards.');
  await book();
  await openEntry('lighthouse');
  await act('lighthouse', 'Edit');
  await page.keyboard.type(' Mostly Breton ones.');
  fact('Keeps bees.');
  rig.bus.publish('memory.changed', {});
  await page.waitForTimeout(500);
  assert.match(await page.inputValue('.mem-list .mem-field'), /Breton/);
  await page.keyboard.press('Enter');
  await entry('Keeps bees').waitFor();
  assert.match(store().item(i.id).text, /Breton/);
});

test('a private chat: chosen before the first message, sent with it once, marked in the title and the list; the next chat is ordinary', async () => {
  await newChat();
  assert.equal(await page.isVisible('#chat-private'), false);
  await page.click('#head-private');
  assert.equal(await page.innerText('#chat-private'), 'Not remembered');
  assert.match(await page.innerText('#greet-sub'), /will not remember/);
  await page.reload(); await online(); // the choice stays with the new chat
  await page.waitForSelector('#chat-private:not([hidden])');
  await say('Something between us');
  assert.equal(await page.isVisible('#head-private'), false, 'no longer a choice');
  assert.equal(await page.isVisible('#chat-private'), true);
  assert.equal(sends().at(-1).private, true);
  await say('And one more');
  assert.equal(sends().at(-1).private, undefined);
  await page.waitForSelector('.chat-item:has-text("Something between us") .ci-private');
  await newChat();
  assert.equal(await page.isVisible('#chat-private'), false);
  await say('An ordinary chat');
  assert.equal(sends().at(-1).private, undefined);
  await page.click('.chat-item:has-text("Something between us")');
  await page.waitForSelector('#chat-private:not([hidden])');
});

test('words typed for a private chat stay with it: New keeps the choice, and a refused message comes back private', async () => {
  await newChat();
  await page.click('#head-private');
  await page.fill('#hud-chat-input', 'half a thought');
  await page.click('.chat-item:has-text("An ordinary chat")');
  await page.waitForSelector('#chat-output .chat-line.user:has-text("An ordinary chat")');
  assert.equal(await page.isVisible('#chat-private'), false);
  await newChat();
  assert.equal(await page.inputValue('#hud-chat-input'), 'half a thought');
  assert.equal(await page.isVisible('#chat-private'), true);
  const id = await page.evaluate(() => localStorage.getItem('jarvis.server.conv'));
  // sent, but the connection went before it arrived: the box gives it back after the next connection
  await page.evaluate((c) => localStorage.setItem('jarvis.outbox', JSON.stringify([{ id: 'lost1', convId: `${c}x`, text: 'a lost secret', private: true }])), id);
  await page.fill('#hud-chat-input', '');
  await newChat(); // an ordinary one now
  assert.equal(await page.isVisible('#chat-private'), false);
  await page.reload(); await online();
  await page.waitForFunction(() => document.getElementById('hud-chat-input').value.includes('a lost secret'));
  assert.equal(await page.isVisible('#chat-private'), true);
  await page.fill('#hud-chat-input', '');
  await newChat();
});

test('the follow-up is the greeting, seen once, and the first reply carries its id; a private one does not', async () => {
  let thread = { id: 't-1', text: 'The physics paper was today, sir. Survivable?' };
  let seen = 0;
  const p = await openDesk({ route: (q) => q.route(/\/api\/memory\/greeting/, (r) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (r.request().method() === 'POST') { seen += 1; thread = null; return r.fulfill({ status: 200, headers, json: { ok: true } }); }
    return r.fulfill({ status: 200, headers, json: { thread } });
  }) });
  const line = () => p.innerText('#chat-empty h2');
  await waitFor(async () => (await line()) === 'The physics paper was today, sir. Survivable?');
  await waitFor(() => seen === 1);
  await p.reload(); await online(p);
  await waitFor(async () => /Survivable/.test(await line())); // still that new chat
  await p.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:mode')));
  await waitFor(async () => /Survivable/.test(await p.innerText('#jm-caption')));
  await p.waitForTimeout(900);
  await p.keyboard.press('Escape');
  await p.waitForSelector('#page-chat', { state: 'visible' });
  await say('It went well', p);
  assert.equal(sends(p).at(-1).thread, 't-1');
  await say('Thank you', p);
  assert.equal(sends(p).at(-1).thread, undefined);
  await newChat(p);
  assert.doesNotMatch(await line(), /Survivable/);
  thread = { id: 't-2', text: 'The wrench is due back, sir.' };
  await say('Something else', p);
  await newChat(p);
  await waitFor(async () => /wrench/.test(await line()));
  await waitFor(() => seen === 2);
  await p.click('#head-private');
  await waitFor(async () => !/wrench/.test(await line())); // he could not follow the answer: an ordinary greeting
  assert.match(await line(), /sir/i);
  await p.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:mode')));
  await p.waitForSelector('#page-jarvis', { state: 'visible' });
  await waitFor(async () => (await p.innerText('#jm-caption')).trim());
  assert.doesNotMatch(await p.innerText('#jm-caption'), /wrench/);
  await p.waitForTimeout(900);
  await p.keyboard.press('Escape');
  await p.waitForSelector('#page-chat', { state: 'visible' });
  await p.click('#head-private'); // off again before anything was sent: it is back
  await waitFor(async () => /wrench/.test(await line()));
  await p.click('#head-private');
  await say('Between us', p);
  assert.deepEqual([sends(p).at(-1).thread, sends(p).at(-1).private], [undefined, true]);
  await newChat(p); // not answered, so not lost: the next ordinary chat has it, and it can be answered there
  await waitFor(async () => /wrench/.test(await line()));
  await say('I took it back', p);
  assert.equal(sends(p).at(-1).thread, 't-2');
  await newChat(p);
  assert.doesNotMatch(await line(), /wrench/);
  assert.equal(seen, 2, 'the server is told once');
  await p.context().close();
});

test('said instead of typed: the first voice.start of a chat carries private or the follow-up, a later one neither', async () => {
  const p = await openDesk({ route: (q) => q.route(/\/api\/memory\/greeting/, (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, json: { thread: r.request().method() === 'GET' ? { id: 't-3', text: 'The ladder is still out, sir.' } : null } })) });
  // the real way of talking, with Chrome's pretend microphone; the server here has no voice, so the page is told that it has
  const talk = () => p.evaluate(async () => {
    (await import('/src/core/server-link.js')).state.voice = { enabled: true };
    const { startTalk, hush } = await import('/src/core/server-voice.js');
    await startTalk();
    hush();
  });
  const last = async (n) => { await waitFor(() => sentBy.get(p).filter((m) => m.type === 'voice.start').length === n); const { private: secret, thread } = sentBy.get(p).filter((m) => m.type === 'voice.start').at(-1); return { secret, thread }; };
  await waitFor(async () => /ladder/.test(await p.innerText('#chat-empty h2')));
  await talk();
  assert.deepEqual(await last(1), { secret: undefined, thread: 't-3' });
  await p.click('#head-private');
  await talk();
  assert.deepEqual(await last(2), { secret: true, thread: undefined });
  await say('Typed after that', p);
  await talk();
  assert.deepEqual(await last(3), { secret: undefined, thread: undefined });
  await p.context().close();
});

test('deleting a chat says what stays, and nothing of the kind for a private one', async () => {
  const del = async (name) => {
    await page.locator('.chat-item', { hasText: name }).first().focus();
    await page.keyboard.press('Delete');
    const words = await page.innerText('#ask-dialog');
    await page.keyboard.press('Escape');
    return words;
  };
  assert.match(await del('An ordinary chat'), /What JARVIS learned from it stays\. See Memory\./);
  assert.doesNotMatch(await del('Something between us'), /See Memory/);
});

test('the phone: the page from the drawer, a private chat, the follow-up', async () => {
  fact('Collects lighthouse postcards.');
  const p = await openPhone();
  await p.click('#m-bar-right [aria-pressed]');
  assert.match(await p.innerText('#m-greet-sub'), /will not remember/);
  await p.fill('#m-input', 'A phone secret'); await p.dispatchEvent('#m-send', 'click');
  await p.waitForSelector('#m-log .m-msg.assistant');
  assert.equal(sends(p).at(-1).private, true);
  assert.match(await p.innerText('#m-title-sub'), /not remembered/);
  await p.evaluate(() => document.getElementById('m-input').blur());
  await p.waitForTimeout(400);
  await p.click('#m-menu');
  await p.waitForSelector('.m-drow:has-text("A phone secret") .m-drow-kind.quiet');
  await p.waitForTimeout(350);
  await p.click('#m-d-memory');
  await p.click('.mem-item:has-text("lighthouse") summary');
  await p.click('.mem-item:has-text("lighthouse") >> text=Delete');
  await p.waitForSelector('.mem-undo');
  const wide = await p.evaluate(() => [...document.querySelectorAll('#m-p-memory *')].filter((n) => n.getBoundingClientRect().right > innerWidth + 1).length);
  assert.equal(wide, 0, 'nothing runs off the screen');
  await p.click('[data-tab="chat"]');
  await waitFor(() => store().items().length === 0);
  await p.context().close();

  const q = await (await browser.newContext({ ...devices['iPhone 15'] })).newPage();
  watch(q);
  let thread = { id: 't-9', text: 'The paper was today, sir. Survivable?' };
  let seen = 0;
  await q.route(/\/api\/memory\/greeting/, (r) => { if (r.request().method() === 'POST') { seen += 1; thread = null; } return r.fulfill({ json: { thread } }); });
  await q.goto(`http://localhost:${PORT}/${PHONE}#token=${api.uiToken}`);
  await waitFor(async () => (await q.innerText('.m-greet')) === 'The paper was today, sir. Survivable?');
  await waitFor(() => seen === 1);
  await q.click('#m-bar-right [aria-pressed]');
  assert.doesNotMatch(await q.innerText('.m-greet'), /Survivable/);
  await q.click('#m-bar-right [aria-pressed]');
  assert.match(await q.innerText('.m-greet'), /Survivable/);
  await q.click('#m-bar-right [aria-pressed]');
  await q.fill('#m-input', 'Between us'); await q.dispatchEvent('#m-send', 'click');
  await waitFor(() => sends(q).at(-1)?.private === true);
  await q.waitForSelector('#m-log .m-msg.assistant');
  await q.evaluate(() => document.getElementById('m-input').blur());
  await q.click('#m-bar-right [aria-label="New chat"]');
  await waitFor(async () => /Survivable/.test(await q.innerText('.m-greet')));
  assert.equal(seen, 1);
  await q.fill('#m-input', 'It went well'); await q.dispatchEvent('#m-send', 'click');
  await waitFor(() => sends(q).at(-1)?.thread === 't-9');
  await q.context().close();
});

test('no script errors', () => assert.deepEqual(errors.filter((e) => !/transformCallback/.test(e)), []));

test('the phone: forget everything is locked until the word is there, and the field can be tapped', async () => {
  fact('Keeps bees.');
  const p = await openPhone();
  await p.click('#m-menu');
  await p.waitForTimeout(350);
  await p.click('#m-d-memory');
  await p.click('[data-key="forget"]');
  await p.click('#ask-dialog .danger');
  await p.waitForSelector('#ask-dialog h2:text-is("Unread chats are forgotten too")');
  await p.click('#ask-dialog .danger');
  await p.waitForSelector('#ask-dialog input');
  await p.waitForTimeout(300);
  const look = () => p.evaluate(() => { const f = document.querySelector('#ask-dialog input'), b = document.querySelector('#ask-dialog .danger'); return { h: f.getBoundingClientRect().height, font: parseFloat(getComputedStyle(f).fontSize), off: b.disabled, pale: Number(getComputedStyle(b).opacity) < 0.6 }; });
  const a = await look();
  assert.ok(a.h >= 44 && a.font >= 16, JSON.stringify(a)); // under 16 px iOS zooms in
  assert.deepEqual([a.off, a.pale], [true, true]);
  if (process.env.SHOTS_DIR) await p.screenshot({ path: `${process.env.SHOTS_DIR}/forget-phone-3.png` });
  await p.fill('#ask-dialog input', 'Forget');
  assert.equal((await look()).off, false);
  await p.click('#ask-dialog .danger');
  await waitFor(() => store().items().length === 0);
  await p.context().close();
});
