// From the review of 2026-12-29 (docs/decisions.md, RV).
// The chat: Retry and Edit keep what was attached; a repaint keeps what is being typed; maths marks and projects.
// Run alone: node --test --test-force-exit tests/browser/rv-chat.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5242;
let rig; let api; let vite; let browser;

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const idle = (page) => page.waitForSelector('#dock-stop', { state: 'hidden' });

// A window of the app. url: the address it is given (away: one nothing listens on).
async function open({ url = api.wsUrl } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(([u, token]) => { if (!localStorage.getItem('jarvis.server')) localStorage.setItem('jarvis.server', JSON.stringify({ url: u, token })); }, [url, api.uiToken]);
  await page.goto(`http://localhost:${VITE_PORT}/index.html`);
  await page.waitForSelector(url === api.wsUrl ? '#target-switch[data-link="on"]' : '#hud-chat-input', { timeout: 30000 });
  return page;
}

test('Retry and Edit send the attached file again', async () => {
  const page = await open();
  const users = () => rig.model.requests.at(-1).body.messages.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text ?? '').join('')));
  const answered = async (n) => { await waitFor(async () => (await page.textContent('#chat-output')).includes(`answer ${n}`)); await idle(page); };
  const send = async (text, n) => { rig.model.script({ content: `answer ${n}` }); await page.fill('#hud-chat-input', text); await page.keyboard.press('Enter'); await answered(n); };
  await send('one', 1);
  await page.evaluate(async () => { await (await import('/src/core/attachments.js')).addFile(new File(['THE-FILE-TEXT'], 'plan.txt')); });
  await send('what is in it', 2);
  assert.match(users().at(-1), /THE-FILE-TEXT/);

  rig.model.script({ content: 'answer 3' });
  await page.locator('.chat-regen').click();
  await answered(3);
  assert.equal(users().filter((t) => /what is in it/.test(t)).length, 1);
  assert.match(users().at(-1), /THE-FILE-TEXT/, 'Retry sends the file with the question');
  assert.match(users()[0], /one/, 'the turn before is kept');

  await page.locator('.chat-line.user').last().hover();
  await page.locator('.chat-edit').last().click();
  await waitFor(async () => await page.inputValue('#hud-chat-input') !== '');
  assert.equal(await page.inputValue('#hud-chat-input'), 'what is in it');
  await send('and the second line?', 4);
  assert.match(users().at(-1), /THE-FILE-TEXT/, 'Edit gives the file back to the message');
  await page.context().close();
});

test('a repaint keeps what is being typed: a folder name, a project page, the personalisation', async () => {
  const page = await open();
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
  const page = await open();
  await page.evaluate(async () => { const p = await import('/src/core/projects.js'); p.updateProject(p.createProject('Boat').id, { instructions: 'Talk like a sailor.' }); });
  await page.locator('.folder-item', { hasText: 'Boat' }).click({ button: 'right' }); // the server keeps the folders of the tests before this one too
  await page.locator('#app-menu button', { hasText: 'Instructions' }).click();
  await page.waitForSelector('.proj-notes', { state: 'visible' });
  assert.equal(await page.locator('.proj-notes').inputValue(), 'Talk like a sailor.');
  await page.context().close();
});

test('maths marks leave code and shell variables alone, and the LaTeX editor keeps what it cannot hold', async () => {
  const page = await open();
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
  const page = await open({ url: 'ws://127.0.0.1:9/ws' });
  const marked = await page.evaluate(async () => { const p = await import('/src/core/projects.js'); const made = p.createProject('Boat'); return [made.id, localStorage.getItem('jarvis.projects.unsent') ?? localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('.unsent')) ?? '')]; });
  assert.match(marked[1], new RegExp(marked[0]));
  await page.context().close();
});
