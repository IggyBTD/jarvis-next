// A chat opened from disk looks as it did when its reply had just ended: the same parts in the same order and place, whatever ended it. And
// saved chats of many shapes are drawn whole: nothing over the words, nothing outside the column, no empty bubble, no error.
// Run alone: node --test tests/browser/redraw.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const PORT = 5313;
let rig; let api; let vite; let browser;
before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${PORT}`); } });
  const { invoke } = rig.router; // a step that runs until it is stopped
  rig.router.invoke = (call, o) => (call.args?.hold ? new Promise((_, no) => { o.signal.addEventListener('abort', () => no(o.signal.reason)); }) : invoke(call, o));
  api = await startApi(rig);
  for (const [id, chat] of Object.entries(SHAPES)) fs.writeFileSync(file(id), JSON.stringify({ id: idOf(id), title: id, createdAt: AT, updatedAt: AT, lastTarget: 'pc', ...(Array.isArray(chat) ? { messages: chat } : chat) }));
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

async function open(ui, { width = 1280, theme = 'dark', server = true, init } = {}) {
  const phone = ui === 'phone';
  const ctx = await browser.newContext(phone ? devices['iPhone 15'] : { viewport: { width, height: 800 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  if (init) await page.addInitScript(init);
  await page.addInitScript(([url, token, design, look, enabled]) => {
    localStorage.setItem('jarvis.server', JSON.stringify({ enabled, url, token }));
    localStorage.setItem('jarvis.ui', design);
    localStorage.setItem('jarvis.theme', look);
    localStorage.setItem('jarvis.zoom', '1.3');
    localStorage.setItem('jarvis.christmas', 'off');
  }, [api.wsUrl, api.uiToken, ui, theme, server]);
  await page.goto(`http://localhost:${PORT}/${phone ? `mobile.html#token=${api.uiToken}` : ui === 'classic' ? 'classic.html' : 'index.html'}`);
  if (server) await page.waitForSelector(phone ? '#m-app[data-state="online"]' : '#target-switch[data-link="on"]', { timeout: 30000 });
  if (width < 1100) await page.evaluate(() => document.getElementById('ws-toggle').click()); // there the panel lies over the conversation
  return page;
}
const resume = (page, id) => page.evaluate(async (x) => (await import('/src/core/chat-ui.js')).runAppCommand(`/resume ${x}`), id);
const settled = (page) => page.waitForTimeout(400); // the line fades in (200 ms), the logo glides (280 ms), the row shows (150 ms)

// ---- live against saved -------------------------------------------------------------------------------------------------------------------
// What the reader sees of each part: its kind, its place, its words, and where the logo and the row are. Not compared: the thought (it is
// never saved), and the clock.
const look = (page) => page.evaluate(() => {
  const box = document.getElementById('chat-output');
  const top = box.firstElementChild.getBoundingClientRect().top;
  const at = (e) => { if (!e || !e.checkVisibility({ opacityProperty: true })) return null; const r = e.getBoundingClientRect(); return [r.left, r.top - top, r.height].map(Math.round).join(' '); };
  return [...box.children].filter((l) => l.checkVisibility() && !l.matches('.thought-line')).map((l) => ({
    kind: [...l.classList].filter((c) => c !== 'empty').sort().join(' '), at: at(l), logo: at(l.querySelector('.orb')), row: at(l.querySelector('.chat-meta')),
    words: (l.querySelector('.steps-label') ?? l.querySelector('.chat-text')).innerText.trim(),
  }));
});
const slow = (content) => ({ content, chunk: 5, delayMs: 40 });
const says = (text) => (page) => page.waitForSelector(`#chat-output .chat-line.assistant:has-text("${text}")`);
const VOLUME = [{ name: 'get_volume', arguments: {} }];
const HELD = [{ name: 'get_volume', arguments: { hold: true } }];
const runs = (page) => page.waitForSelector('#chat-output .steps.live .steps-label:has-text("Reading")');
const TURNS = { // what the model does, and what is awaited before Stop is pressed (none: it ends by itself)
  'an answer': [[{ content: 'All of it.' }]],
  'steps and an answer': [[{ content: 'I will look.', toolCalls: VOLUME }, { content: 'It is at 40.' }]],
  'stopped before a word': [[{ hang: true }], (page) => page.waitForSelector('#dock-stop:visible')],
  'stopped in the middle of a word': [[slow('A long answer. '.repeat(20))], says('long')],
  'stopped in a code block': [[slow(`Code:\n\n\`\`\`js\n${'const a = 1;\n'.repeat(20)}`)], says('const')],
  'stopped with half a tag': [[{ content: '<jarvis-art', chunk: 20, delayMs: 700 }], (page) => page.waitForSelector('#chat-output .chat-line.assistant:not(.pending)', { state: 'attached' })],
  'stopped after a step': [[{ content: 'Pulling up your inboxes now.', toolCalls: VOLUME }, { hang: true }], (page) => page.waitForSelector('#chat-output .steps-label:has-text("Working")')],
  'stopped in a step': [[{ content: 'Closing it.', toolCalls: HELD }], runs],
  'the model fails': [[{ status: 400, message: 'broken on purpose' }]],
  'the model fails after a step': [[{ content: 'I will look.', toolCalls: VOLUME }, { status: 400, message: 'broken on purpose' }]],
  'the output limit': [[{ content: 'Code:\n\n```js\nconst a', length: true }]],
};
for (const ui of ['classic', 'nodes']) {
  test(`${ui}: opened again it looks as it did when it ended`, async () => {
    const page = await open(ui);
    for (const [name, [script, until]] of Object.entries(TURNS)) {
      const text = `${ui}, ${name}`;
      await page.click('#new-chat');
      await page.waitForFunction(() => !document.querySelector('#chat-output .chat-line'));
      rig.model.script(...script);
      await page.fill('#hud-chat-input', text);
      await page.press('#hud-chat-input', 'Enter');
      if (until) { await until(page); await page.evaluate(() => document.getElementById('dock-stop').click()); }
      await page.waitForFunction((t) => document.querySelector('#chat-output .chat-line.user')?.textContent.includes(t) && document.getElementById('dock-stop').hidden, text);
      await waitFor(() => rig.orchestrator.busyIds().length === 0);
      await page.mouse.move(2, 2);
      await settled(page);
      const live = await look(page);
      const id = rig.conversations.list().find((c) => rig.conversations.get(c.id).messages[0].content === text).id;
      await page.evaluate(() => document.activeElement.blur());
      await resume(page, id);
      await settled(page);
      assert.deepEqual(await look(page), live, name);
      if (/^stopped/.test(name)) {
        const end = await page.locator('#chat-output .chat-line').last().evaluate((e) => ({ text: e.innerText, box: getComputedStyle(e).borderTopWidth, mono: /mono/i.test(getComputedStyle(e).fontFamily) }));
        assert.deepEqual(end, { text: 'Stopped', box: '0px', mono: false }, 'a quiet line');
      }
      assert.deepEqual(await page.evaluate(faults, '#chat-output'), [], name);
    }
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

// ---- saved chats of many shapes -----------------------------------------------------------------------------------------------------------
const AT = '2026-05-04T10:00:00.000Z';
const idOf = (name) => `s-${name.replace(/\W+/g, '-')}`;
const file = (name) => path.join(rig.cfg.dataDir, 'conversations', `${idOf(name)}.json`);
const u = (content, more) => ({ role: 'user', content, target: 'pc', ts: AT, ...more });
const a = (content, more) => ({ role: 'assistant', content, target: 'pc', ts: AT, ...more });
const used = (content, result, id = 'c1') => [a(content, { tool_calls: [{ id, type: 'function', function: { name: 'get_volume', arguments: '{}' } }] }), { role: 'tool', tool_call_id: id, name: 'get_volume', content: result, target: 'pc', ts: AT }];
const DONE = '[PC] get_volume finished:\n<untrusted source="get_volume">\n{"level":40}\n</untrusted>';
const LONG = 'some words that go on '.repeat(30);
const SHAPES = {
  'steps last': [u('q'), ...used('Looking.', DONE)],
  'steps only': [u('q'), ...used('', DONE), a('')],
  'step states': [u('q'), ...used('One.', '[PC] get_volume failed: no', 'c1'), ...used('Two.', '[PC] get_volume was not run: the user did not approve this action.', 'c2'), a('Done.')],
  'server died': { messages: [u('q'), ...used('Looking.', DONE)], writing: { text: 'Half a sen', target: 'pc' } },
  'only spaces': [u('q'), a('\n ', { ended: 'Stopped' })],
  'an empty fence': [u('q'), a('```', { ended: 'Stopped' })],
  'half an artifact': [u('q'), a('<jarvis-artifact id="x" ty', { ended: 'Stopped' })],
  'half a diagram': [u('q'), a('Look:\n\n```svg\n<svg viewBox="0 0 9 9"><rect', { ended: 'Stopped' })],
  'only a picture': [u('', { images: ['img-1.png'] }), a('A cat.')],
  'files': [u(`read\n\n${[1, 2, 3, 4, 5].map((n) => `<attached-file name="${'long-name-'.repeat(n * 3)}.txt">\ntext\n</attached-file>`).join('\n\n')}`), a('Read.')],
  'long words': [u('W'.repeat(300)), a(`${'M'.repeat(300)} \`${'c'.repeat(300)}\` https://example.com/${'path/'.repeat(60)}`)],
  'wide table': [u('q'), a(`|${' column head |'.repeat(14)}\n|${' --- |'.repeat(14)}\n|${' cell text |'.repeat(14)}`)],
  'wide code': [u('q'), a(`\`\`\`bash\n${'npm install '.repeat(40)}\n\`\`\`\n\n1. a\n   - b\n     - ${LONG}`)],
  'high numbers': [u('q'), a('998. a\n999. b\n1000. c')],
  'maths': [u('$x^2$'), a(`$$${'x_1 + '.repeat(60)}y$$\n\nand $\\frac{a}{b}$ and broken $\\frac{$`)],
  'right to left': [u('שלום 👨‍👩‍👧'), a('مرحبا! هذا نص طويل.\n\n- عنصر')],
  'html that leaves its place': [u('q'), a('Before\n\n<div style="position:fixed;top:0;left:0;width:900px;height:900px">over it all</div>\n\n<p style="margin-top:-80px">pulled up</p>\n\n<img width="3000">')],
  'an old file': { messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: null, tool_calls: [{ id: 'z' }] }, { role: 'tool', content: null }, { role: 'odd', content: 'x' }, { role: 'user', content: null }, { role: 'user', content: [{ type: 'text', text: 'parts' }] }, { role: 'assistant', content: 'last', ts: 'yesterday', stats: {} }] },
  'a long chat': Array.from({ length: 200 }, (_, i) => [u(`Question ${i}`), a(`Answer ${i}.`)]).flat(),
};
// Runs in the page. What is wrong with the conversation as drawn (empty: nothing).
function faults(log) {
  const out = [];
  const box = document.querySelector(log);
  const cs = getComputedStyle(box);
  const zoom = document.documentElement.currentCSSZoom ?? 1;
  const left = box.getBoundingClientRect().left + parseFloat(cs.paddingLeft) * zoom;
  const right = box.getBoundingClientRect().left + (box.clientWidth - parseFloat(cs.paddingRight)) * zoom;
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const inside = (e, r) => { // the part of a box that its scrollers show
    let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
    for (let n = e; n !== box; n = n.parentElement) if (getComputedStyle(n).overflowX !== 'visible') { const q = n.getBoundingClientRect(); l = Math.max(l, q.left); t = Math.max(t, q.top); rr = Math.min(rr, q.right); b = Math.min(b, q.bottom); }
    return rr - l > 1 && b - t > 1 ? { left: l, top: t, right: rr, bottom: b } : null;
  };
  const over = (p, q, x, y) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > x && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > y;
  const words = [];
  for (const line of box.children) {
    if (!seen(line)) continue;
    const from = words.length;
    const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const t = walk.currentNode, e = t.parentElement;
      if (!t.data.trim() || !seen(e) || e.closest('.katex, .chat-stats, .copy-word, svg')) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const r of range.getClientRects()) { const part = inside(e, r); if (part) words.push({ t, part }); }
    }
    if (words.length === from && !line.querySelector('.katex, figure, .artifact-card')) out.push(`empty: ${line.className}`);
    const r = line.getBoundingClientRect();
    if (!line.matches('.user') && Math.abs(r.left - left) > 2) out.push(`left edge: ${line.className}`);
  }
  for (const { t, part } of words) if (part.left < left - 2 || part.right > right + 2) out.push(`outside the column: ${t.data.slice(0, 30)}`);
  for (const logo of box.querySelectorAll('.orb')) for (const { t, part } of words) if (seen(logo) && over(logo.getBoundingClientRect(), part, 1, 3)) out.push(`the logo is over: ${t.data.slice(0, 30)}`);
  words.forEach((p, i) => words.slice(Math.max(0, i - 20), i).forEach((q) => { if (p.t !== q.t && over(p.part, q.part, 2, (p.part.bottom - p.part.top) * 0.5)) out.push(`over each other: ${p.t.data.slice(0, 20)} and ${q.t.data.slice(0, 20)}`); }));
  if (box.scrollWidth > box.clientWidth + 1) out.push('scrolls sideways');
  if (/undefined|\bnull\b|NaN|Invalid Date|\[object/.test(box.innerText)) out.push('a value that is none');
  if (/Drawing a diagram|Writing|Making an/.test(box.innerText)) out.push('says it is still being written');
  const col = [...box.querySelectorAll('th')].find((c) => c.getBoundingClientRect().width < 40 * zoom);
  if (col) out.push('a table column of single letters');
  return [...new Set(out)];
}
for (const [ui, opts] of [['classic', {}], ['nodes', { width: 960, theme: 'light' }], ['phone', {}]]) {
  test(`${ui}: saved chats of every shape are drawn whole`, async () => {
    const page = await open(ui, opts);
    const log = ui === 'phone' ? '#m-log' : '#chat-output';
    for (const name of Object.keys(SHAPES)) {
      if (ui === 'phone') await page.evaluate(async (id) => (await import('/src/mobile/link.js')).openChat(id), idOf(name));
      else await resume(page, idOf(name));
      await page.waitForFunction(([t, s]) => document.querySelector(s).textContent === t, [name, ui === 'phone' ? '.m-title-main' : '#chat-title']);
      await page.addStyleTag({ content: '.chat-line { content-visibility: visible !important; }' }); // all of it is measured, not only what is in view
      await settled(page);
      assert.deepEqual(await page.evaluate(faults, log), [], name);
      if (name === 'only a picture') assert.match(await page.innerText(log), /Picture[\s\S]*A cat/);
      if (name === 'server died') assert.match(await page.innerText(log), /Half a sen[\s\S]*The server stopped before this was finished/);
    }
    assert.ok(await page.isVisible(log));
    if (ui !== 'phone') { // opened twice, and one after the other without waiting: the last one is shown, once
      await Promise.all(['a long chat', 'steps last', 'steps last'].map((n) => resume(page, idOf(n))));
      assert.equal(await page.locator('#chat-output .chat-line').count(), 3);
    }
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

test('opened while a step runs: the logo is in the run row, not over the words; opened from Jarvis Mode: drawn like any other', async () => {
  const page = await open('classic');
  rig.model.script({ content: 'Closing it.', toolCalls: HELD });
  await page.fill('#hud-chat-input', 'running meanwhile');
  await page.press('#hud-chat-input', 'Enter');
  await runs(page);
  const id = rig.orchestrator.busyIds()[0];
  await resume(page, idOf('steps last'));
  await resume(page, id);
  await page.waitForSelector('#chat-output .steps.live .steps-lead .orb');
  await settled(page);
  assert.deepEqual(await page.evaluate(faults, '#chat-output'), []);
  await page.evaluate(() => document.getElementById('dock-stop').click());
  await waitFor(() => rig.orchestrator.busyIds().length === 0);
  await page.evaluate(() => document.querySelector('.mode-btn[data-page="jarvis"]').click());
  await page.waitForFunction(() => document.body.dataset.page === 'jarvis' && !document.body.dataset.sweeping);
  await resume(page, idOf('steps last'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.body.dataset.page === 'chat' && !document.body.dataset.sweeping);
  await settled(page);
  assert.deepEqual(await page.evaluate(faults, '#chat-output'), []);
  assert.equal(await page.locator('#chat-output .chat-line').count(), 3);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// ---- local mode: the window keeps its chats itself (the stub stands in for the desktop app) ----------------------------------------------
test('local mode: how a reply and its steps ended is read back from the saved chat', async () => {
  const page = await open('classic', { server: false, init: () => {
    const call = (id) => [{ role: 'assistant', content: 'Looking.', tool_calls: [{ id, type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] }];
    const all = window.__saved = { old: { meta: '{"id":"old","name":"old"}', history: JSON.stringify([{ role: 'user', content: [{ type: 'text', text: 'read it' }, { type: 'text', text: '[image]' }] }, ...call('1'), { role: 'tool', tool_call_id: '1', content: 'the file' }, { role: 'assistant', content: 'Half\n\n(Stopped by the user.)' }, { role: 'user', content: 'again' }, ...call('2'), { role: 'tool', tool_call_id: '2', content: 'Failed: no such file' }, { role: 'assistant', content: '(No answer: gone)' }]) } };
    window.__TAURI_INTERNALS__ = { transformCallback: () => 0, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, invoke: async (cmd, x) => {
      if (cmd === 'session_save') { all[x.id] = { meta: x.meta, history: x.history }; return null; }
      if (cmd === 'session_list') return Object.values(all).map((s) => JSON.parse(s.meta));
      if (cmd === 'session_load') return all[x.id].history;
      throw new Error('not in this stub');
    } };
  } });
  await page.route('http://localhost:1234/**', (r) => (/completions/.test(r.request().url()) ? undefined : r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { models: [{ type: 'llm', key: 'ternary-bonsai-2.5-27b', loaded_instances: [{ id: 'one', config: { context_length: 32768 } }] }] } })));
  await page.waitForSelector('#send-btn');
  await resume(page, 'old');
  const lines = await page.locator('#chat-output .chat-line').evaluateAll((l) => l.map((e) => (e.querySelector('.steps-label') ?? e.querySelector('.chat-text')).innerText));
  assert.deepEqual(lines.map((t) => t.trim()), ['read it', 'Looking.', 'Read "a.txt"', 'Half', 'Stopped', 'again', 'Looking.', 'Reading "a.txt" (failed)', 'Could not reach the model: gone']);
  assert.equal(await page.locator('#chat-output .file-card').count(), 1);
  await page.click('#new-chat');
  await page.fill('#hud-chat-input', 'never answered');
  await page.press('#hud-chat-input', 'Enter');
  await page.click('#dock-stop');
  await settled(page);
  const live = await look(page);
  assert.equal(live.at(-1).words, 'Stopped');
  const id = await waitFor(() => page.evaluate(() => Object.keys(window.__saved).find((k) => /Stopped by the user/.test(window.__saved[k].history) && k !== 'old')));
  await resume(page, id);
  await settled(page);
  assert.deepEqual((await look(page)).map(({ kind, words, at }) => ({ kind, words, at })), live.map(({ kind, words, at }) => ({ kind, words, at })));
  await page.context().close();
});
