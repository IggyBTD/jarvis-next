// From the review of 2026-12-29 (docs/decisions.md, RV).
// The chat without the server: Retry and Edit keep what was attached, and Stop holds while the chat is being compacted.
// Run alone: node --test --test-force-exit tests/browser/rv-chat.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5242;
let vite; let browser;

before(async () => {
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); });

const idle = (page) => page.waitForSelector('#dock-stop', { state: 'hidden' });
const textOf = (m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text ?? '').join(''));

// A page with a fake LM Studio. asked: every chat request; hold(body) true: the request is left unanswered.
async function open({ ctx = 40960, hold = () => false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const asked = [];
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  await page.route('http://localhost:1234/**', (route) => {
    const url = route.request().url();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.endsWith('/api/v1/models')) { const m = (key) => ({ key, type: 'llm', max_context_length: ctx, loaded_instances: [{ id: key, config: { context_length: ctx } }] }); return route.fulfill({ headers: cors, json: { models: ['ternary-bonsai-2.5-27b', 'qwen/qwen3-14b'].map(m) } }); }
    if (!url.endsWith('/v1/chat/completions')) return route.fulfill({ headers: cors, json: {} });
    const body = JSON.parse(route.request().postData());
    asked.push(body.messages);
    if (hold(body)) return undefined;
    return route.fulfill({ headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: `data: ${JSON.stringify({ choices: [{ delta: { content: `answer ${asked.length}` } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } })}\n\ndata: [DONE]\n\n` });
  });
  await page.goto(`http://localhost:${VITE_PORT}/index.html`);
  await page.waitForSelector('#hud-chat-input');
  const send = async (text) => { const n = asked.length; await page.fill('#hud-chat-input', text); await page.keyboard.press('Enter'); await waitFor(() => asked.length > n); await idle(page); };
  const attach = (name, text) => page.evaluate(async ([n, t]) => { await (await import('/src/core/attachments.js')).addFile(new File([t], n)); }, [name, text]);
  const users = () => asked.at(-1).filter((m) => m.role === 'user').map(textOf);
  return { page, asked, send, attach, users };
}

test('Retry and Edit send the attached file again', async () => {
  const { page, asked, send, attach, users } = await open();
  await send('one');
  await attach('plan.txt', 'THE-FILE-TEXT');
  await send('what is in it');
  assert.match(users().at(-1), /THE-FILE-TEXT/);

  await page.locator('.chat-regen').click();
  await waitFor(() => asked.length === 3);
  await idle(page);
  assert.equal(users().filter((t) => /what is in it/.test(t)).length, 1);
  assert.match(users().at(-1), /THE-FILE-TEXT/, 'Retry sends the file with the question');
  assert.match(users()[0], /one/, 'the turn before is kept');

  await page.locator('.chat-line.user').last().hover();
  await page.locator('.chat-edit').last().click();
  await waitFor(async () => await page.inputValue('#hud-chat-input') !== '');
  assert.equal(await page.inputValue('#hud-chat-input'), 'what is in it');
  await send('and the second line?');
  assert.match(users().at(-1), /THE-FILE-TEXT/, 'Edit gives the file back to the message');
  await page.context().close();
});

test('Stop while the chat is being compacted starts no reply', async () => {
  const summary = (body) => !body.tools; // the request for the summary is the one without tools
  const { page, asked, send } = await open({ ctx: 16000, hold: summary });
  const long = 'word '.repeat(2200);
  for (const n of [1, 2, 3, 4]) await send(`${n} ${long}`);
  const before = asked.length;
  await page.fill('#hud-chat-input', 'five');
  await page.keyboard.press('Enter');
  await waitFor(() => asked.length > before); // the summary, which never comes back
  await page.locator('#dock-stop').click();
  await idle(page);
  await page.waitForTimeout(500);
  assert.equal(asked.length, before + 1, 'no reply is asked for after Stop');
  await page.context().close();
});

test('the approval card shows all of what is approved, and hidden characters as codes', async () => {
  const { page } = await open();
  const shown = await page.evaluate(async () => {
    const { approvalCard } = await import('/src/core/tool-cards.js');
    const card = approvalCard({ name: 'edit_file', args: { path: 'a\u202eb.js', old_text: `${'x'.repeat(9000)}END-OF-OLD`, new_text: `${'y'.repeat(9000)}\u200bEND-OF-NEW` }, primary: 'a.js', reason: 'r', suggestedRule: 'edit_file(a.js)' });
    const other = approvalCard({ name: 'browser_type', args: { selector: '#q', text: 'THE-TYPED-TEXT' }, primary: '#q', reason: 'r', suggestedRule: 'browser_type' });
    return [card.el.textContent, other.el.textContent];
  });
  assert.match(shown[0], /END-OF-OLD/);
  assert.match(shown[0], /\[U\+200B\]END-OF-NEW/);
  assert.match(shown[0], /a\[U\+202E\]b\.js/);
  assert.match(shown[1], /THE-TYPED-TEXT/);
  await page.context().close();
});

test('a repaint keeps what is being typed: a folder name, a project page, the personalisation', async () => {
  const { page } = await open();
  await page.evaluate(async () => { (await import('/src/core/projects.js')).createProject('Old name'); });
  await page.locator('.folder-item').dblclick();
  await page.locator('.folder-item .ci-edit').fill('Half ty');
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:sessions-changed')));
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.folder-item .ci-edit').count(), 1, 'the field is still there');
  assert.equal(await page.locator('.folder-item .ci-edit').inputValue(), 'Half ty');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.folder-item .ci-name').textContent(), 'Old name', 'nothing was saved by the repaint');

  await page.evaluate(async () => (await import('/src/core/whiteboard-mode.js')).setPage('projects'));
  await page.locator('.proj-card').click();
  await page.locator('.proj-notes').click();
  await page.keyboard.type('first ');
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:sessions-changed')));
  await page.waitForTimeout(200);
  await page.keyboard.type('second');
  assert.equal(await page.locator('.proj-notes').inputValue(), 'first second');

  const go = (name) => page.evaluate(async (n) => (await import('/src/core/whiteboard-mode.js')).setPage(n), name);
  await go('settings');
  await page.evaluate(() => { const a = document.getElementById('prompt-personal'); a.value = 'not saved yet'; a.dispatchEvent(new Event('input')); });
  await go('chat');
  await go('settings');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.getElementById('prompt-personal').value), 'not saved yet');
  await page.context().close();
});

test('a folder of the default design leads to its instructions', async () => {
  const { page } = await open();
  await page.evaluate(async () => { const p = await import('/src/core/projects.js'); p.updateProject(p.createProject('Boat').id, { instructions: 'Talk like a sailor.' }); });
  await page.locator('.folder-item').click({ button: 'right' });
  await page.locator('#app-menu button', { hasText: 'Instructions' }).click();
  await page.waitForSelector('.proj-notes', { state: 'visible' });
  assert.equal(await page.locator('.proj-notes').inputValue(), 'Talk like a sailor.');
  await page.context().close();
});

test('maths marks leave code and shell variables alone, and the LaTeX editor keeps what it cannot hold', async () => {
  const { page } = await open();
  const got = await page.evaluate(async () => {
    const { renderBlocks } = await import('/src/core/markdown.js');
    const { setMathText } = await import('/src/core/inline-math.js');
    const html = (t) => { const d = document.createElement('div'); d.innerHTML = renderBlocks(t, { done: true }).join(''); return d; };
    const code = ['~~~\nre = /\\(a\\)/\n~~~', 'Text.\n\n    re = /\\(a\\)/\n'].map((t) => html(t).querySelector('code')?.textContent.trim());
    const list = !!html('1. The sum:\n\n    \\[ a+b \\]\n').querySelector('.katex');
    const name = document.createElement('p');
    return { code, list, variables: [setMathText(name, 'is $PATH/$HOME set?'), name.textContent], maths: setMathText(document.createElement('p'), 'let $x^2$ be') };
  });
  assert.deepEqual(got.code, ['re = /\\(a\\)/', 're = /\\(a\\)/']);
  assert.ok(got.list, 'maths indented under a list item is still maths');
  assert.deepEqual(got.variables, [false, 'is $PATH/$HOME set?']);
  assert.ok(got.maths);

  const toggle = () => page.evaluate(async () => (await import('/src/core/latex-mode.js')).toggleLatexMode());
  await page.fill('#hud-chat-input', '/model coding');
  await toggle();
  await page.waitForTimeout(1500); // the editor is loaded on first use
  assert.equal(await page.inputValue('#hud-chat-input'), '/model coding');
  await page.fill('#hud-chat-input', '$a+b$');
  await toggle();
  await page.waitForTimeout(500);
  assert.equal(await page.inputValue('#hud-chat-input'), '$a+b$');
  await page.context().close();
});

test('projects changed while the server was away stay marked through a restart', async () => {
  const { page } = await open();
  const marked = await page.evaluate(async () => { const p = await import('/src/core/projects.js'); const made = p.createProject('Boat'); return [made.id, localStorage.getItem('jarvis.projects.unsent') ?? localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('.unsent')) ?? '')]; });
  assert.match(marked[1], new RegExp(marked[0]));
  await page.context().close();
});
