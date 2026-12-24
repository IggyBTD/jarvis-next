// The browser and the rules around it: what a chat that only read web pages may do, and which page the model is shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markTainted, isTainted, isWebOnly, askWhenTainted, taintOf } from '../../server/core/taint.js';
import { onlyLastPages } from '../../server/core/orchestrator.js';
import { render, registerBrowserTools } from '../../server/core/browser-tools.js';

test('only web pages: known as such until anything else comes in, and never again after that', () => {
  const web = markTainted(null, 'browser_navigate result', 'now');
  assert.deepEqual([isTainted(web), isWebOnly(web)], [true, true]);
  assert.equal(isWebOnly(markTainted(web, 'browser_click result')), true);
  const mixed = markTainted(web, 'gmail_search result');
  assert.deepEqual([isTainted(mixed), isWebOnly(mixed)], [true, false]);
  assert.equal(isWebOnly(markTainted(mixed, 'browser_read result')), false);
  assert.equal(isWebOnly(markTainted(markTainted(null, 'file_read result'), 'browser_read result')), false);
  assert.equal(isWebOnly({ tainted: true }), false);
});

test('a chat of web pages in a mode that runs changes uses the browser unasked, and nothing else', () => {
  const o = { webOnly: true };
  assert.equal(askWhenTainted('browser_click', { ref: 'e1' }, o), null);
  assert.equal(askWhenTainted('browser_navigate', { url: 'https://example.org/a' }, o), null);
  assert.ok(askWhenTainted('browser_navigate', { url: 'file:///c:/x' }, o));
  for (const name of ['web_fetch', 'gmail_send', 'memory_save']) assert.deepEqual(askWhenTainted(name, { url: 'https://x.example' }, o), askWhenTainted(name, { url: 'https://x.example' }), `${name} is as before`);
  assert.ok(askWhenTainted('browser_click', { ref: 'e1' }), 'in every other case a click asks');
});

test('the request keeps the newest version of the last three pages; the chat keeps them all', () => {
  const big = (n, v) => ({ role: 'tool', name: 'browser_click', content: `{"url":"https://x/${n}?v=${v}"}\n\n${'line\n'.repeat(500)}` });
  const all = [big('a', 1), big('b', 1), { role: 'tool', name: 'file_read', content: 'y'.repeat(3000) }, big('a', 2), big('c', 1), big('d', 1), { role: 'tool', name: 'browser_tabs', content: '{}' }];
  const out = onlyLastPages(all);
  assert.deepEqual(out.map((m, i) => m === all[i]), [false, false, true, true, true, true, true]);
  assert.match(out[0].content, /x\/a\?v=1.*\n\[The page as it was then/); assert.ok(all[0].content.length > 2000);
});

test('a page is given as lines, everything else as JSON', () => {
  assert.equal(render({ status: 'ok', page: 'a\nb' }), '{"status":"ok"}\n\na\nb');
  assert.equal(render({ tabs: [] }), '{"tabs":[]}');
});

test('a tab the person lent: what is read there ends "only web pages", and a press there asks in every mode', async () => {
  assert.equal(isWebOnly(markTainted(markTainted(null, 'browser_navigate result'), taintOf('browser_read', { ok: true, private: true }))), false);
  assert.equal(isWebOnly(markTainted(null, taintOf('browser_read', { ok: false, private: true }))), false);
  assert.equal(isWebOnly(markTainted(null, taintOf('browser_read', { ok: true }))), true);
  const tools = new Map(); registerBrowserTools({ register: (d) => tools.set(d.name, d) });
  const calls = [], asked = [];
  const ctx = (yes) => ({ runsUnasked: () => true, caps: { browser: async (_m, p) => { calls.push(p); return { status: 200, json: p === '/confirm' ? { status: 'ok', url: 'u', yours: true } : { status: 'needs_approval', id: 'i', kind: 'yours', element: 'Press "Plain"', url: 'https://a.example/', reason: 'r', yours: true, screenshot: 'x' } }; } }, escalate: async (q) => { asked.push(q); return { approved: yes, decision: yes ? 'approve' : 'deny' }; } });
  const no = await tools.get('browser_click').handler({ text: 'Plain' }, ctx(false)); assert.equal(no.yours, true); assert.match(no.error, /did not approve/); assert.deepEqual(calls, ['/click']);
  const ok = await tools.get('browser_click').handler({ text: 'Plain' }, ctx(true)); assert.equal(ok.yours, true); assert.equal(calls.at(-1), '/confirm');
  assert.deepEqual([asked[0].tier, asked[0].action, asked.length], ['T3', 'browser_yours', 2]); assert.match(asked[0].summary, /your own tab.*Press "Plain"/);
});
