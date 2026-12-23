// The two sides of the browser with profiles that last: what the person may open, what a page may reach, and the tools JARVIS has.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createBrowserService } from '../../sidecars/browser-guard/server.js';
import { outline } from '../../sidecars/browser-guard/outline.js';
import { loadConfig } from '../../server/core/config.js';
import { tmpDir, rmDir, waitFor } from '../helpers.js';

const base = loadConfig({ only: ['policy.json'] }).policy.browser, policy = { ...base, denyDomains: [...base.denyDomains, 'denied.example'] };
const hits = [];
let dir, a, b, A, B;
const page = {
  '/set': '<title>set</title><script>document.cookie="who=me;max-age=9999"</script>', '/get': '<script>document.title="c:"+document.cookie</script>',
  '/search': '<title>S</title><form action="/found"><input name=q><button>Search</button></form>', '/found': '<title>Found</title><h1>Results</h1>',
  '/buy': '<title>B</title><form action="/found"><input name=x><button>Pay now</button></form>',
  '/all': '<title>All</title><select><option>Red</option><option>Blue</option></select><button onclick="document.title=confirm(\'Sure?\')">Ask</button><input type=file onchange="document.title=files[0].name"><a href="/dl" download>Save</a><a href="/found" target=_blank>New window</a><div onmouseover="document.title=\'over\'">Menu</div>',
  '/moving': '<title>M</title><body onmousedown="document.title=event.clientX+\' \'+event.clientY" style="height:100vh;margin:0"><b style="position:fixed;width:30px;height:30px;background:red;animation:a .5s infinite alternate linear"></b><style>@keyframes a{to{transform:translateX(90px)}}</style>',
  '/late': '<title>Late</title><script>setTimeout(()=>document.body.append("ready now"),1800)</script><p>wait</p>',
};
const site = async () => { const s = http.createServer((q, r) => { hits.push(`${q.headers.host} ${q.url}`); if (q.url === '/dl') { r.writeHead(200, { 'content-disposition': 'attachment; filename="../evil.txt"' }); r.end('x'); return; } r.writeHead(200, { 'content-type': 'text/html' }); r.end(page[q.url.split('?')[0]] ?? (q.url === '/reach' ? `<title>r</title><img src="${B}/stolen"><img src="http://denied.example:${b.address().port}/denied"><script>new WebSocket("${B.replace('http', 'ws')}/ws")</script>` : 'x')); }); await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); return s; };
before(async () => { dir = tmpDir('sides'); a = await site(); b = await site(); A = `http://127.0.0.1:${a.address().port}`; B = `http://127.0.0.1:${b.address().port}`; });
after(() => { a?.close(); b?.close(); if (dir) rmDir(dir); });
const make = (o = {}) => createBrowserService({ policy, profiles: path.join(dir, 'p'), workspace: dir, downloads: path.join(dir, 'dl'), ...o });
const ref = (r, name) => new RegExp(`${name}[^\\n]*\\[((?:f\\d+)?e\\d+)\\]`).exec(r.page ?? r.text)?.[1];

test('the person may open an address on this computer; JARVIS may not, and neither may a page reach another one', async () => {
  const s = make();
  try {
    assert.equal((await s.handle('navigate', { url: `${A}/get` })).status, 'refused');
    assert.equal((await s.handle('view_navigate', { url: `${A}/reach` })).status, 'ok');
    await new Promise((k) => setTimeout(k, 700));
    assert.deepEqual(hits.filter((h) => /stolen|denied|\/ws/.test(h)), []);
    assert.equal((await s.handle('navigate', { url: `${A}/get` })).status, 'refused', 'what the person typed opens nothing for JARVIS');
    await s.handle('view_navigate', { url: `${A}/set` });
  } finally { await s.stop(); }
  const again = make();
  try { await again.handle('view_navigate', { url: `${A}/get` }); assert.equal((await again.handle('view_navigate', { url: `${A}/get` })).title, 'c:who=me', 'a login lasts'); } finally { await again.stop(); }
});

test('the deny list holds on the person\'s side too, where only the proxy looks', async () => {
  const s = make({ profiles: null, allowLoopback: true, resolve: async () => [{ address: '127.0.0.1' }] });
  try { await s.handle('view_navigate', { url: `${A}/reach` }); await waitFor(() => hits.some((h) => h.endsWith('/stolen'))); await new Promise((k) => setTimeout(k, 300)); assert.equal(hits.some((h) => h.endsWith('/denied')), false); } finally { await s.stop(); }
});

test('JARVIS\'s tools: a search runs, paying asks, lists, hover, questions, files, downloads, tabs, waiting', async () => {
  const s = make({ profiles: null, allowLoopback: true });
  const yes = async (r) => { assert.equal(r.status, 'needs_approval', JSON.stringify(r)); return s.handle('confirm', { id: r.id }); };
  try {
    let r = await s.handle('navigate', { url: `${A}/search` });
    r = await yes(await s.handle('type', { ref: ref(r, 'textbox'), text: 'cats' }));
    r = await s.handle('click', { ref: ref(r, 'button "Search"') }); assert.equal(r.title, 'Found', 'a search form asks nobody');
    r = await s.handle('back', {}); await s.handle('type', { ref: ref(r, 'textbox'), text: 'dogs' }); r = await s.handle('press', { key: 'Enter' }); assert.match(r.url, /q=dogs/);
    r = await s.handle('navigate', { url: `${A}/buy` }); assert.equal((await s.handle('click', { ref: ref(r, 'button') })).kind, 'submit', 'the words on it count, whatever the form does');
    r = await s.handle('navigate', { url: `${A}/all` });
    r = await s.handle('select', { ref: ref(r, 'combobox'), option: 'Blue' }); assert.match(r.page, /Blue" \[selected\]/);
    assert.equal((await s.handle('hover', { text: 'Menu' })).title, 'over');
    r = await s.handle('read', {}); r = await s.handle('click', { ref: ref(r, 'button "Ask"') }); assert.equal(r.question, 'Sure?');
    assert.match((await s.handle('read', {})).reason, /browser_dialog/);
    r = await yes(await s.handle('dialog', { accept: true })); assert.equal(r.title, 'true');
    fs.writeFileSync(path.join(dir, 'cv.txt'), 'x'); const f = ref(r, 'button "Choose File"');
    assert.equal((await s.handle('upload', { ref: f, file: '../../secret' })).status === 'needs_approval', false);
    r = await yes(await s.handle('upload', { ref: f, file: 'cv.txt' })); assert.equal(r.title, 'cv.txt');
    await s.handle('click', { text: 'Save' }); r = await waitFor(async () => { const x = await s.handle('save_download', {}); return x.status === 'needs_approval' && x; }); r = await s.handle('confirm', { id: r.id });
    assert.equal(path.dirname(r.savedAs), path.join(dir, 'downloads'));
    r = await s.handle('click', { text: 'New window' }); assert.deepEqual([r.title, r.tabs], ['Found', 2]);
    r = await s.handle('tabs', { do: 'list' }); assert.equal(r.tabs.length, 2);
    r = await s.handle('tabs', { do: 'close' }); assert.equal(r.tabs.length, 1);
    await s.handle('navigate', { url: `${A}/late` }); assert.match((await s.handle('wait', { text: 'ready now' })).page, /ready now/);
    assert.equal((await s.handle('click', { ref: 'e9999' })).status, 'error');
  } finally { await s.stop(); }
});

// width x height of a PNG, or of a JPEG (what a slow computer is sent instead while the page moves)
const pixels = (d) => { if (d[0] === 0x89) return `${d.readUInt32BE(16)}x${d.readUInt32BE(20)}`; for (let i = 2; i < d.length; i += 2 + d.readUInt16BE(i + 2)) if (d[i + 1] >= 0xc0 && d[i + 1] <= 0xc3) return `${d.readUInt16BE(i + 7)}x${d.readUInt16BE(i + 5)}`; return null; };
test('watched at twice the scale, a page that keeps moving is sent at that scale, and a click lands', async () => {
  const s = make({ profiles: null, allowLoopback: true });
  const sizes = []; let title = '';
  const res = Object.assign(new EventEmitter(), { writeHead() {}, end() {}, writableNeedDrain: false, write(b) { if (b[0] === 1) { const m = JSON.parse(b.subarray(5)); title = m.tabs?.find((t) => t.id === m.shown)?.title ?? title; } else if (b[0] === 2) sizes.push(pixels(b.subarray(5))); return true; } });
  try {
    await s.handle('view_input', { events: [{ t: 'size', w: 500, h: 400, dpr: 2, near: true }] });
    await s.stream(res);
    await s.handle('view_navigate', { url: `${A}/moving` });
    await new Promise((k) => setTimeout(k, 1000));
    const from = sizes.length;
    await new Promise((k) => setTimeout(k, 1000));
    assert.ok(sizes.length - from > 5, `${sizes.length - from} pictures in a second`);
    assert.equal(sizes.at(-1), '1000x800');
    await s.handle('view_input', { events: [{ t: 'down', x: 390, y: 260, b: 0, n: 1 }, { t: 'up', x: 390, y: 260, b: 0, n: 1 }] });
    await waitFor(() => title === '390 260');
  } finally { res.emit('close'); await s.stop(); }
});

test('the outline keeps what can be used and what can be read', () => {
  const raw = '- generic [ref=e1]:\n  - link [ref=e2] [cursor=pointer]:\n    - /url: https://a.example/x\n    - strong: All\n  - paragraph [ref=e3]: Some words\n  - generic [ref=e4] [cursor=pointer]: Tap me\n  - button "Go" [ref=e5]';
  assert.equal(outline(raw).text, 'link "All" [e2]\nSome words\nclickable [e4]: Tap me\nbutton "Go" [e5]');
  assert.match(outline(raw, { find: 'all' }).text, /https:\/\/a\.example\/x/);
  assert.match(outline(raw, { max: 20 }).more, /left/);
});
