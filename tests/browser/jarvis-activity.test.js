// What JARVIS is doing, around the sphere of Jarvis Mode, in real Chrome: the messages come from the server over its own link (a real turn with
// a tool and an approval, and the same messages published on the server's bus where a test needs to hold a step open).
// SHOTS_DIR=<folder> writes pictures.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor as wait } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { createVoice } from '../../server/voice/session.js';
import { createVad } from '../../server/voice/engines.js';

const VITE_PORT = 5182, SHOTS = process.env.SHOTS_DIR;
let rig, api, vite, browser, ctx, page;
const errors = [];
const waitFor = (fn) => wait(fn, { timeout: 8000, step: 30 });
const tone = (ms) => { const b = Buffer.alloc(24 * ms * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / 9) * 9000 * (0.5 + 0.5 * Math.sin(i / 1500))), i * 2); return b; };
let browserAt = { host: null, icon: null, loading: false };
const svc = { ms: 700, stt: 0 };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); f['voice.json'].enabled = true; } });
  rig.model.native.loaded.set('ternary-bonsai-2.5-27b', 98304);
  const voice = createVoice({ voiceCfg: rig.cfg.voice, vad: createVad(rig.cfg.voice.vad), targetState: rig.target, orchestrator: rig.orchestrator, labelOf: (id) => id, ready: async () => true,
    stt: async () => { await pause(svc.stt); return { text: 'what is new', language: 'en' }; }, tts: async () => tone(svc.ms), send: (c, o) => c.ws.send(JSON.stringify(o)), sendBinary: (c, b) => c.ws.send(b) });
  api = await startApi(rig, { voice });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  const args = [...(process.env.MIC ? [`--use-file-for-fake-audio-capture=${process.env.MIC}`] : []), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  browser = await chromium.launch({ channel: 'chrome', headless: true, args }).catch(() => chromium.launch({ headless: true, args }));
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', permissions: ['microphone'] });
  page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.christmas', 'off'); localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [api.wsUrl, api.uiToken]);
  await page.route('**/browser/site*', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: browserAt })); // where JARVIS's own browser is, and the icon of it
  await page.goto(`http://localhost:${VITE_PORT}/index.html`);
  await page.waitForSelector('#target-switch:not([hidden])');
  await page.evaluate(async () => (await import('/src/core/telemetry-view.js')).ingestTelemetry({ CPU_Load: 23, GPU_Compute_Load: 61, GPU_VRAM_Usage: 13.4, GPU_VRAM_Total: 16 }, true));
  await page.keyboard.press('Control+Shift+J');
  await waitFor(() => page.evaluate(() => document.body.dataset.page === 'jarvis' && !document.querySelector('.jw-overlay')));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${n}.png`) }); };
const conv = () => page.evaluate(() => localStorage.getItem('jarvis.server.conv'));
const send = async (type, body) => rig.bus.publish(type, { convId: await conv(), ...body });
const call = (name, args = {}, target = 'pc') => send('tool.call', { name, args, target });
const result = (name, r = { ok: true }) => send('tool.result', { name, queued: false, denied: false, summary: '', detail: '', ...r });
const sats = () => page.evaluate(() => [...document.querySelectorAll('.jm-sat:not([data-leaving])')].map((s) => ({ name: s.querySelector('b').textContent, count: s.querySelector('i').textContent, state: s.dataset.state, note: s.querySelector('.jm-sat-note').textContent })));
const states = async () => (await sats()).map((s) => `${s.name}${s.count}:${s.state}`).join(' ');
const gone = () => waitFor(() => page.evaluate(() => !document.querySelector('.jm-sat')));
const word = () => page.textContent('#jm-state');
const boxes = () => page.evaluate(() => { // everything that must stay clear of everything else
  const list = ['.jm-tl', '.jm-tr', '.jm-bl', '.jm-br', '.jm-notch', '#jm-status', '#jm-caption', '.jm-bar', '.jm-tip', '#jm-job', '.jm-ring'].map((s) => [s, document.querySelector(s)]).filter(([, e]) => e.getClientRects().length);
  document.querySelectorAll('.jm-sat').forEach((s, i) => list.push([`disc ${i}`, s.querySelector('.jm-sat-disc')], [`text ${i}`, s.querySelector('.jm-sat-text')]));
  const b = list.map(([n, e]) => [n, e.getBoundingClientRect()]), [ring] = b.filter(([n]) => n === '.jm-ring').map(([, r]) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 }));
  const off = b.filter(([, p]) => p.left < 0 || p.top < 0 || p.right > innerWidth || p.bottom > innerHeight).map(([n]) => `${n} off the page`);
  const inRing = b.filter(([n, p]) => /^(disc|text|#jm-job|#jm-status)/.test(n) && Math.hypot(Math.max(p.left - ring.x, 0, ring.x - p.right), Math.max(p.top - ring.y, 0, ring.y - p.bottom)) < ring.r).map(([n]) => `${n} on the ring`);
  const cap = document.getElementById('jm-caption').getBoundingClientRect().top;
  if (!document.getElementById('jm-job').hidden && cap < ring.y + ring.r + 5) off.push('the steps on the caption');
  const flat = b.filter(([n]) => n !== '.jm-ring');
  return [...off, ...inRing, ...flat.flatMap(([x, p], i) => flat.slice(i + 1).filter(([, q]) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom).map(([y]) => `${x} on ${y}`))];
});
const MANY = [['google_gmail_search', { query: 'a long search for the newest invoices of this year' }], ['web_search', { query: 'weather in Reykjavik over the holidays' }], ['calendar_change', { do: 'create', title: 'Dinner with the whole family' }], ['github_search', { query: 'open pull requests' }],
  ['notion_search', { query: 'plans' }], ['web_fetch', { url: 'https://a-very-long-name-of-a-website-that-goes-on.example.org/news' }], ['read_file', { path: 'C:/notes/a very long file name that goes on and on and on.txt' }], ['set_timer', { minutes: 10, label: 'tea' }]];
beforeEach(async () => { await send('chat.error', { reason: 'aborted' }); await gone(); });

test('a real turn: thinking, one tool with its words, a tick, and once he has spoken the trace goes', async () => {
  svc.ms = 900;
  rig.model.script({ toolCalls: [{ name: 'set_volume', arguments: { level: 30 } }], delayMs: 60 }, { content: 'The volume is at thirty percent, sir.', chunk: 3, delayMs: 60 });
  await page.click('#jm-keys'); await page.keyboard.type('volume to thirty'); await page.keyboard.press('Enter');
  await waitFor(async () => await word() === 'Thinking');
  await waitFor(async () => await states() === 'Sound:running');
  assert.equal((await sats())[0].note, 'Setting the volume to 30%');
  assert.equal(await page.textContent('#jm-live'), 'Setting the volume to 30%');
  await waitFor(async () => await states() === 'Sound:ok');
  await waitFor(async () => await word() === 'Speaking');
  await pause(350); await shot('turn-speaking');
  assert.equal(await states(), 'Sound:ok', 'the trace stays while he speaks');
  await gone();
  await page.keyboard.press('Escape');
});

// What the canvas really draws, picture by picture: the 48 nodes (the first 96 circles: halo and core of each), then the lines on top.
const record = () => page.evaluate(() => {
  const g = document.querySelector('canvas.jm-sphere').getContext('2d'), size = document.querySelector('canvas.jm-sphere').offsetWidth;
  let now = null, from = null; window.pictures = [];
  g.clearRect = function (...a) { now = { t: performance.now(), size, circles: [], lines: [], port: Object.fromEntries([...document.querySelectorAll('.jm-sat')].map((s) => [s.querySelector('b').textContent, Number(s.dataset.port)])), sat: Object.fromEntries([...document.querySelectorAll('.jm-sat')].map((s) => [s.querySelector('b').textContent, s.style.translate.split(' ').map(parseFloat)])) }; window.pictures.push(now); return CanvasRenderingContext2D.prototype.clearRect.apply(this, a); };
  g.arc = function (x, y, ...a) { now?.circles.push([x, y]); return CanvasRenderingContext2D.prototype.arc.call(this, x, y, ...a); };
  g.moveTo = function (x, y) { from = [x, y]; return CanvasRenderingContext2D.prototype.moveTo.call(this, x, y); };
  g.lineTo = function (x, y) { if (now?.circles.length >= 96) now.lines.push([from, [x, y]]); return CanvasRenderingContext2D.prototype.lineTo.call(this, x, y); };
});
const recorded = () => page.evaluate(() => { const g = document.querySelector('canvas.jm-sphere').getContext('2d'); for (const k of ['clearRect', 'arc', 'moveTo', 'lineTo']) delete g[k]; return window.pictures.filter((p) => p.circles.length >= 96).map((p) => ({ ...p, nodes: p.circles.slice(0, 96).filter((_, i) => i % 2), over: p.circles.slice(96), circles: null })); });
const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;

test('a line keeps its node: over seconds of turning, while others come and go, when dragged, and it starts exactly on that node in every picture', async () => {
  await record();
  await call('google_gmail_search', { query: 'invoices' }); await pause(3200);
  await call('web_search', { query: 'trains' }); await call('calendar_change', { do: 'create', title: 'Dinner' }); await pause(1500);
  const b = await page.locator('.jm-sphere').boundingBox(), [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 12; i++) { await page.mouse.move(x - i * 14, y); await pause(16); } await pause(100); await shot('port-dragged'); await page.mouse.up(); await pause(1800);
  await result('google_gmail_search'); await pause(900);
  const all = (await recorded()).filter((p) => p.port.Gmail >= 0), first = all[0];
  assert.ok(all.length > 100, `${all.length} pictures`);
  for (const name of ['Gmail', 'duckduckgo.com', 'Calendar']) {
    const mine = all.filter((p) => p.port[name] >= 0);
    assert.equal(new Set(mine.map((p) => p.port[name])).size, 1, `${name} stays on one node`);
    const off = mine.filter((p) => { const node = p.nodes[p.port[name]], disc = p.sat[name].map((v) => v + p.size / 2); return !p.lines.some(([a, z]) => same(a, node) && Math.hypot(z[0] - disc[0], z[1] - disc[1]) < 60); });
    assert.ok(off.length <= 12, `${name}: ${off.length} of ${mine.length} pictures without the line on its node`); // the line grows for a quarter of a second
  }
  assert.equal(new Set(Object.values(all.at(-1).port)).size, 3, 'three nodes for three things');
  const settled = all.filter((p) => p.t - first.t > 1500 && p.t - first.t < 4500), node = (p) => p.nodes[p.port.Gmail].map((v) => (v - p.size / 2) / (p.size * 0.17));
  const xs = settled.map((p) => node(p)[0]), other = settled.map((p) => p.nodes[(p.port.Gmail + 20) % 48][0]);
  assert.ok(Math.min(...xs) > 0.6, `on the side of its satellite: ${Math.min(...xs)}`);
  assert.ok(Math.max(...other) - Math.min(...other) > 3, 'and the sphere is not frozen');
  console.log(`# Gmail on node ${first.port.Gmail} in ${all.length} pictures over ${((all.at(-1).t - first.t) / 1000).toFixed(1)} s; its x went from ${Math.min(...all.map((p) => node(p)[0])).toFixed(2)} to ${Math.max(...all.map((p) => node(p)[0])).toFixed(2)} radii`);
});

test('an answer spreads from the port over the links to every node; a question comes through nodes to the port', async () => {
  await call('google_gmail_search', { query: 'invoices' }); await pause(900);
  await record(); await result('google_gmail_search'); await pause(1500);
  const all = await recorded(), reached = new Map();
  for (const p of all) p.nodes.forEach((n, i) => { if (!reached.has(i) && p.over.some((o) => same(o, n))) reached.set(i, p.t); });
  assert.ok(reached.size > 40, `${reached.size} nodes lit`);
  await shot('answer');
});

const status = () => page.evaluate(() => { const p = document.getElementById('jm-status'), s = p.firstElementChild; return document.getElementById('page-jarvis').hasAttribute('data-working') ? s.textContent : ''; });
const bands = () => page.evaluate(() => document.getElementById('jm-status').getAnimations({ subtree: true }).filter((a) => a.animationName === 'work-roll' && a.playState === 'running').length);
test('the status line says the real step, without what was asked for, moves only while he works, and is told once', async () => {
  svc.ms = 900;
  assert.deepEqual([await status(), await bands()], ['', 0], 'nothing to say, nothing moves');
  rig.model.script({ hang: true });
  await page.click('#jm-keys'); await page.keyboard.type('look at my mail'); await page.keyboard.press('Enter');
  await waitFor(async () => await status() === 'Waiting for the model');
  assert.equal(await bands(), 1);
  await waitFor(async () => await page.textContent('#jm-live') === 'Waiting for the model');
  const seen = async (type, body, words) => { await send(type, body); await waitFor(async () => await status() === words); };
  await seen('chat.reasoning', { text: 'hm' }, 'Thinking'); await pause(900); await shot('status-thinking');
  await seen('chat.phase', { phase: 'writing', tool: 'web_search' }, 'Preparing a search');
  await seen('tool.call', { name: 'web_search', args: { query: 'a private matter' }, target: 'pc' }, 'Searching the web');
  await seen('tool.result', { name: 'web_search', ok: true }, 'Waiting for the model');
  await seen('tool.call', { name: 'google_gmail_read', args: { ids: ['a', 'b'], account: 'work' }, target: 'pc' }, 'Reading 2 emails');
  await seen('gate.request', { request: { id: 'x', action: 'google_gmail_read', convId: await conv(), args: {}, tier: 'T2', summary: 'x' } }, 'Waiting for your yes');
  await send('gate.resolved', { id: 'x', decision: 'approve' }); await waitFor(async () => await status() === 'Reading 2 emails');
  await page.evaluate(() => document.querySelector('dialog[open]')?.close());
  await seen('tool.result', { name: 'google_gmail_read', ok: true }, 'Waiting for the model');
  await seen('chat.delta', { text: 'You have ' }, 'Writing the answer'); await pause(300); await shot('status-writing');
  await page.click('#jm-stop'); await waitFor(async () => await status() === '');
  assert.equal(await bands(), 0, 'nothing moves when nothing runs');
  await page.keyboard.press('Escape');
});

test('one tool as six pictures', async () => {
  await call('google_gmail_search', { query: 'invoices' });
  for (let i = 1; i <= 6; i++) { if (i === 5) await result('google_gmail_search'); await pause(i === 1 ? 40 : 130); await shot(`series-${i}`); }
  await waitFor(async () => await states() === 'Gmail:ok');
  await pause(500); await shot('one-done');
});

const signs = () => page.evaluate(() => [...document.querySelectorAll('.jm-sat:not([data-leaving])')].map((s) => { const i = s.querySelector('.jm-sat-sign img'); return { name: s.querySelector('b').textContent, src: i?.src ?? '', w: i?.complete ? i.naturalWidth : 0, seen: i ? Number(getComputedStyle(i).opacity) : 0, globe: Number(s.querySelector('.jm-sat-sign .icon') ? getComputedStyle(s.querySelector('.jm-sat-sign .icon')).opacity : 0), site: 'site' in s.dataset }; }));

test('Gmail and Outlook are two satellites with their own logos; a mail that says its service goes to that one', async () => {
  await call('google_gmail_search', { query: 'invoices' }); await call('microsoft_mail_search', { query: 'invoices' });
  await waitFor(async () => { const s = await signs(); return s.length === 2 && s.every((x) => x.w > 0); });
  const [g, o] = await signs();
  assert.deepEqual([g.name, o.name], ['Gmail', 'Outlook']);
  assert.deepEqual([g.src, o.src], await page.evaluate(async () => { const { logoUrl } = await import('/src/core/brands.js'); return ['gmail', 'outlook'].map(logoUrl); }));
  await pause(500); await shot('gmail-outlook');
  const badge = () => page.evaluate(() => { const m = document.querySelector('.jm-sat-mark'), c = getComputedStyle(m), b = m.getBoundingClientRect(); return { round: Math.abs(b.width - b.height) < 0.5 && c.borderRadius === '50%', filled: c.backgroundColor !== c.color && !/, 0\)$/.test(c.backgroundColor), big: b.width >= 16 }; });
  await result('google_gmail_search'); await call('mail_send', { service: 'microsoft', to: 'a@b.nl' });
  await waitFor(async () => await states() === 'Gmail:ok Outlook×2:running');
  assert.deepEqual(await badge(), { round: true, filled: true, big: true });
  await pause(300); await shot('gmail-done');
});

test('a website: the globe, then its own icon in the same place; a broken one leaves the globe; a click belongs to the page that is open', async () => {
  browserAt = { host: 'example.com', icon: null, loading: true };
  await call('browser_navigate', { url: 'https://www.example.com/a' });
  await waitFor(async () => (await signs())[0]?.name === 'example.com');
  await pause(300);
  assert.deepEqual((await signs()).map((s) => [s.w, s.globe]), [[0, 1]], 'the globe while the icon is on its way');
  const place = () => page.evaluate(() => { const d = document.querySelector('.jm-sat-disc'), b = d.getBoundingClientRect(), s = d.querySelector('.jm-sat-sign').getBoundingClientRect(); return [b.left, b.top, b.width, s.left + s.width / 2, s.top + s.height / 2].map(Math.round); });
  const was = await place();
  browserAt = { host: 'example.com', icon: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path d="M4 4h24v24H4z"/></svg>').toString('base64')}`, loading: false };
  await waitFor(async () => { const [s] = await signs(); return s.w === 32 && s.seen === 1 && s.globe === 0; });
  assert.deepEqual(await place(), was, 'nothing jumped');
  await shot('site-icon');
  await result('browser_navigate'); await call('browser_click', { ref: 'e1' });
  await waitFor(async () => await states() === 'example.com×2:running');
  browserAt = { host: 'broken.test', icon: 'data:image/png;base64,AAAA', loading: false }; // the click led to another site
  await result('browser_click'); await pause(300); await call('browser_read');
  await waitFor(async () => (await states()).endsWith('broken.test:running'));
  await pause(500);
  const [, b] = await signs();
  assert.deepEqual([b.src, b.globe, b.site], ['', 1, false], 'an icon that cannot be drawn leaves the globe');
  await call('web_fetch', { url: 'https://one.test' }); await call('web_fetch', { url: 'https://two.test' });
  await result('web_fetch', { ok: false }); await result('web_fetch');
  await waitFor(async () => /one\.test:failed two\.test:ok$/.test(await states())); // the answers find the right site
  browserAt = { host: null, icon: null, loading: false };
});

test('each service is told once to a screen reader; an address that sends him on is one site; a page that did not open is not where he is', async () => {
  const said = page.evaluate(() => new Promise((r) => { const l = [], o = new MutationObserver(() => l.push(document.getElementById('jm-live').textContent)); o.observe(document.getElementById('jm-live'), { childList: true, characterData: true, subtree: true }); setTimeout(() => { o.disconnect(); r(l.join(' | ')); }, 900); }));
  await call('google_gmail_search', { query: 'x' }); await pause(200); await call('microsoft_mail_read', { ids: ['a'] });
  assert.match(await said, /Gmail.*Outlook/);
  await send('chat.error', { reason: 'aborted' }); await gone();
  browserAt = { host: 'end.example', icon: null, loading: true };
  await call('browser_navigate', { url: 'https://start.example' }); await waitFor(async () => await states() === 'start.example:running');
  browserAt = { host: 'end.example', icon: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path d="M4 4h24v24H4z"/></svg>').toString('base64')}`, loading: false };
  await waitFor(async () => { const [s] = await signs(); return s.name === 'end.example' && s.w === 32; });
  await result('browser_navigate'); await call('browser_read'); await waitFor(async () => await states() === 'end.example×2:running');
  await result('browser_read'); await call('browser_navigate', { url: 'https://closed.example' }); await result('browser_navigate', { ok: false }); await call('browser_read');
  await waitFor(async () => /^end\.example×3:running closed\.example:failed$/.test(await states()));
  browserAt = { host: null, icon: null, loading: false };
});

test('the ninth takes the place of the one that leaves; the others stay where they are; a very long name ends inside the window', async () => {
  for (const [name, args] of MANY) { await call(name, args); await result(name); }
  await waitFor(async () => (await sats()).length === 8 && (await sats()).every((s) => s.state === 'ok')); await pause(500);
  const at = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.jm-sat:not([data-leaving])')].map((s) => [s.querySelector('b').textContent, s.style.translate])));
  const was = await at();
  await page.setViewportSize({ width: 1440, height: 900 });
  await call('web_fetch', { url: 'https://another-very-long-name-of-a-website-here.example.org' }); await pause(120);
  const now = await at(), [first, ...rest] = Object.keys(was);
  assert.deepEqual(rest.map((n) => now[n]), rest.map((n) => was[n])); assert.ok(!(first in now)); assert.equal(Object.keys(now).length, 8);
  await page.setViewportSize({ width: 960, height: 600 }); await pause(400);
  const out = await page.evaluate(() => [...document.querySelectorAll('.jm-sat:not([data-leaving]) .jm-sat-name > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.left < 0 || r.right > innerWidth).length);
  assert.equal(out, 0);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('three at once share the circle; each ends on its own; one fails', async () => {
  await call('google_gmail_search', { query: 'invoices' }); await call('web_search', { query: 'trains to Edinburgh' }); await call('calendar_change', { do: 'create', title: 'Dinner' });
  await waitFor(async () => (await sats()).length === 3);
  assert.equal(await word(), 'Working');
  await pause(500); await shot('three');
  const at = await page.evaluate(() => { const r = document.querySelector('.jm-ring').getBoundingClientRect(); return [...document.querySelectorAll('.jm-sat-disc')].map((d) => { const b = d.getBoundingClientRect(); return [Math.round(b.left + b.width / 2 - r.left - r.width / 2), Math.round(b.top + b.height / 2 - r.top - r.height / 2)]; }); });
  assert.ok(at[0][0] > 0 && at[1][0] < 0 && at[2][0] > 0, `sides ${at}`);
  assert.equal(new Set(at.map(([x, y]) => Math.round(Math.hypot(x, y) / 4))).size, 1, `one circle ${at}`);
  await result('web_search', { ok: false, summary: 'no network' }); await result('google_gmail_search');
  await waitFor(async () => await states() === 'Gmail:ok duckduckgo.com:failed Calendar:running');
  assert.equal((await sats())[1].note, 'Did not work');
  assert.equal(await page.textContent('#jm-live'), 'duckduckgo.com: did not work');
  await pause(300); await shot('failed');
});

test('an approval: the line waits while the dialog asks, goes on after a yes, and a no is said', async () => {
  for (const [yes, end] of [[true, 'Apps:ok'], [false, 'Apps:failed']]) {
    rig.model.script({ toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] }, { content: 'Very good, sir.', delayMs: 200 });
    await page.click('#jm-keys'); await page.keyboard.type('close notes'); await page.keyboard.press('Enter');
    await page.waitForSelector('#gate-dialog[open]');
    await waitFor(async () => await states() === 'Apps:waiting');
    assert.equal((await sats())[0].note, 'Waiting for your yes');
    assert.equal(await word(), 'Waiting for you');
    await pause(300); await shot('approval');
    if (yes) { await page.evaluate(() => document.getElementById('gate-dialog').style.setProperty('visibility', 'hidden')); await shot('waiting'); await page.evaluate(() => document.getElementById('gate-dialog').style.removeProperty('visibility')); }
    await page.click(yes ? '#gate-approve' : '#gate-deny');
    await waitFor(async () => await states() === end);
    if (!yes) assert.equal((await sats())[0].note, 'Not allowed');
    await gone();
    await page.keyboard.press('Escape');
  }
});

test('the same kind again counts; the ninth kind makes the oldest finished one leave; the internal steps are not shown', async () => {
  await call('list_action_categories'); await call('google_gmail_search'); await result('google_gmail_search'); await call('google_gmail_read', { ids: ['a', 'b'] });
  await waitFor(async () => await states() === 'Gmail×2:running');
  assert.equal((await sats())[0].note, 'Reading 2 emails');
  for (const [name, args] of MANY.slice(1)) { await call(name, args); await result(name); }
  await waitFor(async () => (await states()).endsWith('Timer:ok'));
  assert.equal((await sats()).length, 8);
  await pause(400); await shot('many');
  await call('cpu_usage'); await waitFor(async () => /PC:running$/i.test(await states()));
  const now = await states();
  assert.equal((await sats()).length, 8); assert.match(now, /^Gmail×2:running/); assert.doesNotMatch(now, /duckduckgo/);
});

test('a task list is progress along the ring', async () => {
  await call('set_tasks', { title: 'x', tasks: [{ text: 'Find the flights', status: 'done' }, { text: 'Compare the prices', status: 'doing' }, { text: 'Look at hotels' }, { text: 'Look at trains' }, { text: 'Write the summary' }] });
  for (const query of ['a', 'b', 'c']) { await call('web_search', { query }); await result('web_search'); }
  await pause(150); assert.equal(await page.isVisible('#jm-job'), false, 'not before the job proves long');
  await call('web_search', { query: 'flights' });
  await waitFor(async () => await page.isVisible('#jm-job'));
  assert.equal(await page.textContent('#jm-job'), 'Step 2 of 5Compare the prices');
  await pause(600); await shot('tasks');
});

test('stop: what was running is marked as stopped and everything leaves soon', async () => {
  rig.model.script({ hang: true });
  await page.click('#jm-keys'); await page.keyboard.type('look around'); await page.keyboard.press('Enter');
  await waitFor(async () => await word() === 'Thinking');
  await pause(1500); await shot('thinking');
  await call('web_fetch', { url: 'https://example.com' }); await waitFor(async () => await states() === 'example.com:running');
  await page.click('#jm-stop');
  await waitFor(async () => (await sats())[0]?.note === 'Stopped');
  await gone();
  await page.keyboard.press('Escape');
});

test('listening, hearing and speaking each look like themselves', async () => {
  svc.stt = 900; svc.ms = 3000;
  rig.model.script({ content: 'All is quiet, sir. Nothing needs you before the afternoon.' });
  await page.click('#jm-talk'); await page.mouse.move(5, 5);
  await waitFor(async () => await word() === 'Listening'); await pause(1500); await shot('listening');
  await page.keyboard.press('Space'); await waitFor(async () => await word() === 'One moment'); await pause(450); await shot('hearing');
  await waitFor(async () => await word() === 'Speaking'); await pause(1100); await shot('speaking');
  await page.click('#jm-stop'); await waitFor(async () => await word() === 'Ready');
  svc.stt = 0; svc.ms = 700;
});

test('nothing covers anything, from 960x600 to 2560x1440, with eight of them, long words and a task list', async () => {
  await call('set_tasks', { tasks: [{ text: 'Compare every price on every page that was found this morning', status: 'doing' }, ...['b', 'c', 'd', 'e'].map((text) => ({ text }))] });
  for (const [name, args] of MANY) await call(name, args);
  await waitFor(async () => (await sats()).length === 8);
  for (const n of [8, 5, 1]) {
    if (n < 8) { await send('chat.error', { reason: 'aborted' }); await gone(); for (const [name, args] of MANY.slice(0, n)) await call(name, args); await waitFor(async () => (await sats()).length === n); }
    for (const [width, height] of [[960, 600], [1440, 900], [1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width, height }); await pause(500);
      await page.evaluate(() => { document.getElementById('page-jarvis').toggleAttribute('data-working', true); document.querySelector('#jm-status span').textContent = 'Adding "Dinner with the whole family and everybody else" to your calendar'; document.querySelector('#jm-caption span').textContent = 'A long answer that fills both of the lines there are for it. '.repeat(6); });
      assert.deepEqual(await boxes(), [], `${n} at ${width}x${height}`);
      if (n === 8) await shot(`eight-${width}x${height}`);
      const edge = await page.evaluate(() => { const c = document.querySelector('.jm-sphere'), g = c.getContext('2d'), k = c.width, top = (d) => { let m = 0; for (let i = 3; i < d.length; i += 4) m = Math.max(m, d[i]); return m; }; return Math.max(...[[0, 0, k, 2], [0, k - 2, k, 2], [0, 0, 2, k], [k - 2, 0, 2, k]].map((q) => top(g.getImageData(...q).data))); });
      assert.ok(edge <= 2, `the canvas ends unseen: ${edge}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('reduced motion: the same signs, and nothing moves; light; forced colours', async () => {
  const picture = () => page.evaluate(() => document.querySelector('.jm-sphere').toDataURL());
  await page.emulateMedia({ reducedMotion: 'reduce' }); await pause(100);
  const empty = await picture();
  await call('google_gmail_search', { query: 'invoices' }); await call('web_search', { query: 'trains' }); await waitFor(async () => (await sats()).length === 2);
  const ports = () => page.evaluate(() => [...document.querySelectorAll('.jm-sat')].map((s) => s.dataset.port).join()); const was = await ports(); assert.match(was, /^\d+,\d+$/);
  await page.evaluate(() => { document.getElementById('dock-stop').hidden = false; }); await waitFor(async () => await status() === 'Searching the web'); assert.equal(await bands(), 0, 'the words, and no band');
  assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('#jm-status span')).color), /^rgb\(/); await shot('reduced-running');
  const running = await picture(); assert.notEqual(running, empty, 'the lines are there'); await pause(300); assert.equal(await picture(), running, 'and stand still');
  await result('google_gmail_search'); await result('web_search', { ok: false }); await waitFor(async () => await states() === 'Gmail:ok duckduckgo.com:failed');
  assert.notEqual(await picture(), running); assert.equal(await ports(), was); await shot('reduced');
  await send('chat.done', { text: 'x', stats: {} }); await page.evaluate(() => { document.getElementById('dock-stop').hidden = true; }); await gone(); assert.equal(await picture(), empty, 'and gone after the turn');
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' }); await pause(2200);
  await call('google_gmail_search', { query: 'invoices' }); await result('google_gmail_search'); await call('web_search', { query: 'trains to Edinburgh' }); await call('set_volume', { level: 5 }); await result('set_volume', { ok: false });
  await page.evaluate(() => { document.getElementById('dock-stop').hidden = false; }); await pause(1300); await shot('light');
  await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'active' }); await pause(200); await shot('forced');
  assert.equal(await bands(), 0); assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#jm-status span')).backgroundImage), 'none');
  await page.evaluate(() => { document.getElementById('dock-stop').hidden = true; });
  await page.emulateMedia({ forcedColors: 'none' });
});

test('only names that belong to a company get its logo', async () => {
  const got = await page.evaluate(async () => { const { siteLogo, hostOf } = await import('/src/core/brands.js'); return ['https://google.com', 'google.xyz', 'google.com.de', 'evil-github.com', 'github.com.evil.com', 'https://github.com@evil.com', 'evil.notion.site', 'notion.so', 'gmail.com', 'http://[', ''].map((a) => siteLogo(hostOf(a))); });
  assert.deepEqual(got, ['google', null, null, null, null, null, null, 'notion', 'gmail', null, null]);
});

test('every tool has a sign, and the right one', async () => {
  const names = rig.cfg.actions.actions.map((a) => a.name);
  const got = await page.evaluate(async (list) => { const { kindOf } = await import('/src/core/jarvis-activity.js'); return list.map((n) => [n, kindOf(n, { machine: 'PC' })]); }, names);
  const label = Object.fromEntries(got.map(([n, k]) => [n, k.label]));
  const want = { google_gmail_read: 'Gmail', microsoft_mail_read: 'Outlook', apple_mail_search: 'iCloud Mail', google_calendar_events: 'Google Calendar', microsoft_calendar_events: 'Outlook Calendar', apple_calendar_events: 'Apple Calendar', google_drive_search: 'Google Drive', microsoft_onedrive_search: 'OneDrive',
    github_search: 'GitHub', notion_read: 'Notion', mail_send: 'Mail', calendar_change: 'Calendar', drive_write: 'Files', memory_usage: 'PC', schedule_shutdown: 'PC', open_url: 'Web', set_audio_output: 'Sound', remember: 'Memory', run_shortcut: 'Commands' };
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((n) => [n, label[n]])), want);
  const given = await page.evaluate(async () => { const { kindOf } = await import('/src/core/jarvis-activity.js'); const at = (n, args, site) => { const k = kindOf(n, { args, site }); return `${k.label} ${k.logo ?? k.host ?? k.icon}`; };
    return [['mail_send', { service: 'google' }], ['mail_change', { service: 'microsoft' }], ['calendar_change', { service: 'apple' }], ['drive_write', { service: 'microsoft' }], ['web_search', { query: 'x' }], ['open_url', { url: 'https://www.bbc.co.uk/news' }], ['browser_navigate', { url: 'github.com/torvalds' }], ['web_fetch', { url: 'https://mail.google.com/mail' }],
      ['web_fetch', { url: 'https://notgithub.com' }], ['web_fetch', { url: 'https://github.com.evil.example' }], ['open_url', { url: 'file:///C:/x' }], ['open_url', { url: 'localhost:5174' }], ['browser_click', { ref: 'e1' }, 'example.com'], ['browser_click', { ref: 'e1' }], ['web_fetch', { url: 'not a url' }]].map((a) => at(...a)); });
  assert.deepEqual(given, ['Gmail gmail', 'Outlook outlook', 'Apple Calendar apple', 'OneDrive onedrive', 'duckduckgo.com duckduckgo', 'bbc.co.uk bbc.co.uk', 'github.com github', 'mail.google.com gmail', 'notgithub.com notgithub.com', 'github.com.evil.example github.com.evil.example', 'Web globe', 'localhost:5174 localhost:5174', 'example.com example.com', 'Web globe', 'Web globe']);
  const lost = await page.evaluate(async () => { const { logoUrl, SERVICES } = await import('/src/core/brands.js'); const ids = [...new Set([...Object.values(SERVICES).flatMap((s) => Object.values(s).map(([, id]) => id)), 'github', 'notion', 'google', 'microsoft', 'duckduckgo'])];
    return (await Promise.all(ids.map((id) => new Promise((done) => { const i = new Image(); i.onload = () => done(i.naturalWidth ? '' : id); i.onerror = () => done(id); i.src = logoUrl(id); })))).filter(Boolean); });
  assert.deepEqual(lost, [], 'every logo is a picture');
  const icons = [...new Set(got.map(([, k]) => k.icon).filter(Boolean))];
  const blank = await page.evaluate(async (l) => { const { icon } = await import('/src/icons/index.js'); return l.filter((n) => !/<svg/.test(icon(n))); }, icons);
  assert.deepEqual(blank, []);
  if (process.env.KINDS) console.log(Object.entries(Object.groupBy(got, ([, k]) => k.label)).map(([l, v]) => `${l}: ${v.map(([n]) => n).join(' ')}`).join('\n'));
});

test('no errors in the page', () => assert.deepEqual(errors, []));
