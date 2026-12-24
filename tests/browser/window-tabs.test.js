// The real JARVIS window with its web tabs, driven by the real browser helper. Skipped when the window is not built, or is older than this code
// (npm run window). JARVIS_WINDOW_EXE names another build of it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { openWindow, unfit } from '../window-rig.js';
import { waitFor } from '../helpers.js';
import { createBrowserService } from '../../sidecars/browser-guard/server.js';
import { loadConfig } from '../../server/core/config.js';

const base = loadConfig({ only: ['policy.json'] }).policy.browser, policy = { ...base, denyDomains: [...base.denyDomains, 'localhost'] };
const at = 'style="border:0;position:absolute;left:40px;width:200px;height:40px;top:';
const PAGES = {
  '/': '<title>Home</title><a href="/two">Go on</a>', '/two': '<title>Two</title>two',
  '/none': '<script>document.title=[typeof window.ipc,typeof window.jarvisTabs,navigator.webdriver].join()+","+(()=>{try{chrome.webview.postMessage(\'{"web":"new"}\');return "sent"}catch(e){return "no"}})()</script>',
  '/pop': '<title>Pop</title><script>window.open("/two")</script><a href="/two" target=_blank>New window</a>',
  '/set': '<title>set</title><script>document.cookie="who=me;max-age=9999"</script>', '/get': '<script>document.title="c:"+document.cookie</script>',
  '/search': '<title>S</title><form action="/found"><input name=q><button>Search</button></form>', '/found': '<title>Found</title><h1>Results</h1>',
  '/buy': '<title>B</title><form action="/found"><input name=x><button>Pay now</button></form>',
  '/links': '<title>Links</title><a href="/two">Go on</a> <a href="/logout">Log out</a>', '/logout': '<title>Out</title>bye',
  '/item': '<title>Item</title><form action="/found"><input name=x aria-label=Amount><button>Pay now</button></form><button type=button aria-pressed=false onclick="document.title=1">Like</button><form method=post action="/two"><textarea name=body aria-label=Comment></textarea><button>Post</button></form><a id=icon href="/two"><svg width=20 height=20></svg></a>',
  '/all': '<title>All</title><select><option>Red</option><option>Blue</option></select><button onclick="document.title=confirm(\'Sure?\')">Ask</button><button onclick="alert(\'Hello\');document.title=\'told\'">Tell</button><input type=file onchange="document.title=files[0].name"><a href="/dl" download>Save</a><a href="/found" target=_blank>New window</a><div onmouseover="document.title=\'over\'">Menu</div><input type=password name=pw>',
  '/captcha': '<title>Check</title><h1>Checking</h1><p>Please verify you are human</p>',
  '/spot': `<title>Spot</title><button ${at}300px" onclick="document.title=['hit',event.offsetX,event.offsetY].map((n)=>Math.round(n)||n).join(' ')">Spot</button>`,
  '/note': `<title>Note</title><textarea aria-label=Note oninput="document.title='wrote '+value"></textarea><button type=button onclick="document.title='pressed'">Plain</button><a href="/two">Inside</a>`,
  '/slow': `<title>Slow</title><button type=button disabled onclick="document.title='too late'">Later</button><script>setTimeout(()=>document.querySelector('button').disabled=false,2500)</script>`,
};
const hits = [];
const serve = async () => { const s = http.createServer((q, r) => { hits.push(`${q.headers.host} ${q.method} ${q.url}`); if (q.url === '/dl') { r.writeHead(200, { 'content-disposition': 'attachment; filename="notes.txt"' }); r.end('x'); return; } r.writeHead(200, { 'content-type': 'text/html' }); r.end(PAGES[q.url.split('?')[0]] ?? (q.url.startsWith('/reach?') ? reach(decodeURIComponent(q.url.slice(7))) : '<title>none</title>')); }); await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); return s; };
// a page that tries every way it has to reach another address
const reach = (b) => `<title>reach</title><img src="${b}/img"><iframe src="${b}/frame"></iframe><link rel=stylesheet href="${b}/css"><script>const b=${JSON.stringify(b)},l=b.replace('127.0.0.1','localhost'),n=new URL(b).port;for(const u of [b,l,'http://[::1]:'+n,'http://0.0.0.0:'+n,'http://127.1:'+n]){fetch(u+'/fetch',{mode:'no-cors'}).catch(()=>{});try{new WebSocket(u.replace('http','ws')+'/ws')}catch{}new EventSource(u+'/events');navigator.sendBeacon(u+'/beacon')}new Worker(URL.createObjectURL(new Blob(['fetch("'+b+'/worker",{mode:"no-cors"})'])));setTimeout(()=>{document.title='tried'},900)</script>`;

const old = unfit();
let w, svc, a, b, A, B;
const make = (o = {}) => createBrowserService({ policy, allowLoopback: true, windowFile: w.link, workspace: w.dir, ...o });
const skip = () => old;
before(async () => {
  if (old) return;
  a = await serve(); b = await serve(); A = `http://127.0.0.1:${a.address().port}`; B = `http://127.0.0.1:${b.address().port}`;
  w = await openWindow();
  await waitFor(() => fs.existsSync(w.link), { timeout: 8000 });
  svc = make();
  assert.equal((await svc.handle('view_window')).window, true);
  w.say({ web: 'place', x: 300, y: 100, w: 880, h: 680, on: true, zoom: 1.3, dpr: 1 });
}, { timeout: 60_000 });
after(async () => { await svc?.stop(); await w?.close(); for (const s of [a, b]) { s?.closeAllConnections(); s?.close(); } });

const mine = () => w.state().tabs.filter((t) => t.side === 'you');
const shown = () => w.state().tabs.find((t) => t.id === w.state().shown);
const go = async (url, title, tab) => { w.say({ web: 'go', url, ...(tab ? { tab } : {}) }); await w.until(() => shown()?.title === title && !shown().loading); return shown(); };
const ref = (r, name) => new RegExp(`${name}[^\\n]*\\[((?:f\\d+)?e\\d+)\\]`).exec(r.page ?? r.text)?.[1];
const yes = async (r, kind) => { assert.equal(r.status, 'needs_approval', JSON.stringify(r)); if (kind) assert.equal(r.kind, kind); return svc.handle('confirm', { id: r.id }); };
const press = (sel) => w.run('1').then(() => svc.handle('click', { text: sel }));

test('the person: tabs, back and forward, links, a window a page opens; a web page has no way to speak to the window', async (t) => {
  if (skip()) { t.skip(old); return; }
  w.say({ web: 'new' }); await w.until((s) => s.tabs.length === 1);
  await go(`${A}/`, 'Home'); await go(`${A}/two`, 'Two');
  assert.deepEqual([w.state().back, w.state().forward], [true, false]);
  w.say({ web: 'back' }); await w.until(() => shown().title === 'Home'); await w.until((s) => s.forward === true);
  w.say({ web: 'forward' }); await w.until(() => shown().title === 'Two');
  await go(`${A}/none`, 'undefined,undefined,false,sent'); // posted to a door nobody listens at
  await go(`${A}/pop`, 'Pop'); await new Promise((k) => setTimeout(k, 500));
  assert.equal(w.state().tabs.length, 1, 'neither the message nor a window nobody pressed for opens a tab');
  // nor has a frame inside the JARVIS page, where what the model made is shown
  for (const box of ['allow-scripts', null]) assert.equal(await w.run(`new Promise((ok)=>{addEventListener('message',(e)=>setTimeout(ok,500,e.data),{once:true});const f=document.createElement('iframe');${box ? `f.setAttribute('sandbox','${box}');` : ''}f.srcdoc='<script>chrome.webview.postMessage(JSON.stringify({web:"new"}));window.ipc.postMessage(JSON.stringify({web:"lend"}));parent.postMessage("tried","*")<\\/script>';document.body.append(f)})`), 'tried');
  assert.deepEqual([w.state().tabs.length, shown().lent], [1, false]);
  w.say({ web: 'close' }); await w.until((s) => s.tabs.length === 0);
});

test('an address of the person\'s own network: only they can open it, and its page reaches nothing else on this computer', async (t) => {
  if (skip()) { t.skip(old); return; }
  await svc.stop(); svc = make({ allowLoopback: false });
  await svc.handle('view_window');
  w.say({ web: 'new' }); await w.until((s) => s.tabs.length === 1);
  hits.length = 0;
  const tab = await go(`${A}/reach?${encodeURIComponent(B)}`, 'tried'); assert.equal(tab.home, true);
  await new Promise((k) => setTimeout(k, 600));
  assert.deepEqual(hits.filter((h) => !h.startsWith(new URL(A).host)), [], 'not one of its tries got through');
  w.say({ web: 'lend' }); await w.until(() => w.heard.some((m) => m.type === 'note' && /lent/.test(m.text))); assert.equal(shown().lent, false, 'it is never lent');
  assert.equal((await svc.handle('navigate', { url: `${A}/` })).status, 'refused');
  for (const url of ['file:///c:/windows/win.ini', 'edge://settings', 'http://user:pw@example.com/']) { const n = w.heard.length; w.say({ web: 'go', url }); await w.until(() => w.heard.slice(n).some((m) => m.type === 'refused')); }
  w.say({ web: 'close' }); await w.until((s) => s.tabs.length === 0);
  await svc.stop(); svc = make(); await svc.handle('view_window');
});

test('in an ordinary tab every connection goes through the proxy, loopback too: the person\'s and JARVIS\'s', async (t) => {
  if (skip()) { t.skip(old); return; }
  const tries = `${A}/reach?${encodeURIComponent(B.replace('127.0.0.1', 'localhost'))}`; hits.length = 0; // the test lets 127.0.0.1 through and refuses localhost, which only the proxy can do
  w.say({ web: 'new' }); await w.until((s) => s.tabs.length === 1); await go(tries, 'tried'); await svc.handle('navigate', { url: tries }); await new Promise((k) => setTimeout(k, 1500));
  assert.deepEqual(hits.filter((h) => h.startsWith('localhost')), []); assert.equal(shown().home, false);
  await svc.handle('close', {}); w.say({ web: 'close', tab: mine()[0].id }); await w.until((s) => s.tabs.length === 0);
});

test('a second window leaves the tabs to the first and shows the picture', async (t) => {
  if (skip()) { t.skip(old); return; }
  const was = fs.readFileSync(w.link, 'utf8'); const two = await openWindow({ data: w.dir });
  try { assert.deepEqual(await two.run('[typeof window.jarvisTabs, typeof window.ipc]'), ['undefined', 'object']); assert.equal(fs.readFileSync(w.link, 'utf8'), was); } finally { await two.close(); }
  assert.equal(fs.readFileSync(w.link, 'utf8'), was);
});

test('JARVIS\'s tools do in a tab of the window what they do in the hidden Chrome', async (t) => {
  if (skip()) { t.skip(old); return; }
  w.say({ web: 'new' }); await w.until((s) => s.tabs.length === 1); await go(`${A}/set`, 'set');
  let r = await svc.handle('navigate', { url: `${A}/get` }); assert.equal(r.title, 'c:', 'the person\'s cookies are not his');
  assert.equal(shown().title, 'set', 'and their page stays in front');
  r = await svc.handle('navigate', { url: `${A}/search` });
  r = await yes(await svc.handle('type', { ref: ref(r, 'textbox'), text: 'cats' }), 'type');
  r = await svc.handle('click', { ref: ref(r, 'button "Search"') }); assert.equal(r.title, 'Found');
  r = await svc.handle('back', {}); await svc.handle('type', { ref: ref(r, 'textbox'), text: 'dogs' }); r = await svc.handle('press', { key: 'Enter' }); assert.match(r.url, /q=dogs/);
  r = await svc.handle('navigate', { url: `${A}/buy` }); r = await svc.handle('click', { ref: ref(r, 'button') }); assert.equal(r.kind, 'submit'); assert.ok(r.screenshot.length > 1000);
  r = await svc.handle('navigate', { url: `${A}/all` });
  assert.match((await svc.handle('type', { selector: 'input[name=pw]', text: 'x' })).reason, /never typed/);
  r = await svc.handle('select', { ref: ref(r, 'combobox'), option: 'Blue' }); assert.match(r.page, /Blue" \[selected\]/);
  assert.equal((await svc.handle('hover', { text: 'Menu' })).title, 'over');
  r = await svc.handle('click', { text: 'Tell' }); assert.deepEqual([r.pageSaid, r.title], ['Hello', 'told']);
  r = await svc.handle('click', { ref: ref(r, 'button "Ask"') }); assert.equal(r.question, 'Sure?');
  r = await yes(await svc.handle('dialog', { accept: true })); assert.equal(r.title, 'true');
  fs.writeFileSync(path.join(w.dir, 'cv.txt'), 'x');
  r = await yes(await svc.handle('upload', { ref: ref(r, 'button "Choose File"'), file: 'cv.txt' }), 'upload'); assert.equal(r.title, 'cv.txt');
  await svc.handle('click', { text: 'Save' }); r = await waitFor(async () => { const x = await svc.handle('save_download', {}); return x.status === 'needs_approval' && x; }, { timeout: 8000, step: 100 }); r = await yes(r);
  assert.equal(r.savedAs, path.join(w.dir, 'downloads', 'notes.txt')); assert.equal(fs.readFileSync(r.savedAs, 'utf8'), 'x');
  r = await svc.handle('click', { text: 'New window' }); assert.deepEqual([r.title, r.tabs], ['Found', 2]);
  r = await svc.handle('tabs', { do: 'close' }); assert.equal(r.tabs.length, 1);
  r = await svc.handle('navigate', { url: `${A}/captcha` }); assert.equal(r.status, 'captcha');
  await w.until(() => w.heard.findLast((m) => m.type === 'say')?.paused === 'check');
  assert.equal((await svc.handle('click', { text: 'Checking' })).status, 'captcha');
  assert.equal(shown().title, 'set'); assert.ok(!JSON.stringify(await svc.handle('tabs', { do: 'list' })).includes('/set'), 'he never hears of the person\'s tab');
  await svc.handle('close', {}); await w.until((s) => s.tabs.length === 1);
});

test('he presses where he means to, at every zoom, seen or not', async (t) => {
  if (skip()) { t.skip(old); return; }
  for (const zoom of [1, 1.3, 0.8, 2]) {
    w.say({ web: 'place', x: 300, y: 100, w: 880, h: 680, on: true, zoom, dpr: 1 });
    await svc.handle('navigate', { url: `${A}/spot` });
    if (zoom === 2) { w.say({ web: 'show', tab: w.state().tabs.find((x) => x.side === 'jarvis').id }); }
    assert.match((await svc.handle('click', { text: 'Spot' })).title, /^hit (99|100|101) (19|20|21)$/, `zoom ${zoom}`);
  }
  await svc.handle('close', {}); await w.until((s) => s.tabs.length === 1);
});

test('a tab the person lends: he reads it as theirs, asks before he does anything, and loses it when it leaves the site or is taken back', async (t) => {
  if (skip()) { t.skip(old); return; }
  await go(`${A}/note`, 'Note'); const id = shown().id;
  assert.equal((await svc.handle('tabs', { do: 'list' })).tabs.length, 0);
  w.say({ web: 'lend', tab: id }); await w.until(() => shown().lent);
  let r = await waitFor(async () => { const x = await svc.handle('read', {}); return x.url?.endsWith('/note') && x; }, { timeout: 8000 });
  assert.equal(r.yours, true); assert.match(r.text, /textbox "Note"/);
  r = await svc.handle('type', { ref: ref(r, 'textbox "Note"'), text: 'hi there' }); assert.equal(r.kind, 'yours'); assert.match(r.element, /hi there/);
  r = await yes(r); assert.equal(r.title, 'wrote hi there');
  r = await svc.handle('click', { text: 'Plain' }); assert.equal(r.kind, 'yours'); assert.equal(shown().title, 'wrote hi there', 'nothing was pressed yet');
  r = await yes(r); assert.equal(r.title, 'pressed');
  for (const [name, args] of [['press', { key: 'Enter' }], ['back', {}], ['reload', {}]]) assert.equal((await svc.handle(name, args)).status, 'needs_approval', name);
  assert.equal((await svc.handle('scroll', { to: 'down' })).status, 'ok');
  // another site opens in a tab of his own, never here (same-site navigation is the W-23 test below)
  r = await svc.handle('navigate', { url: `${B}/get` }); assert.equal(r.title, 'c:'); assert.equal(shown().title, 'pressed');
  await svc.handle('tabs', { do: 'close' });
  // asked while it was lent, approved after it was taken back: nothing happens
  r = await svc.handle('tabs', { do: 'list' }); await svc.handle('tabs', { do: 'switch', tab: r.tabs[0].tab });
  r = await svc.handle('click', { text: 'Plain' }); w.say({ web: 'take', tab: id }); await w.until(() => !shown().lent);
  assert.equal((await svc.handle('confirm', { id: r.id })).status, 'refused');
  assert.equal((await svc.handle('tabs', { do: 'list' })).tabs.length, 0);
  // off to another site: the person's again before that page even loads
  w.say({ web: 'lend', tab: id }); await w.until(() => shown().lent); await waitFor(async () => (await svc.handle('tabs', { do: 'list' })).tabs.length === 1, { timeout: 8000 });
  w.say({ web: 'go', url: `${B}/two` }); await w.until(() => shown().title === 'Two' && !shown().lent);
  assert.equal((await svc.handle('tabs', { do: 'list' })).tabs.length, 0);
  // and closing his tabs leaves a lent one open
  w.say({ web: 'lend', tab: id }); await w.until(() => shown().lent); await waitFor(async () => (await svc.handle('tabs', { do: 'list' })).tabs.length === 1, { timeout: 8000 });
  await svc.handle('close', {}); await w.until(() => !shown().lent); assert.equal(w.state().tabs.length, 1);
});

test('a lent tab, used as it was handed over: looking around and searching run; another site opens his own tab; deeds still ask (W-23)', async (t) => {
  if (skip()) { t.skip(old); return; }
  await svc.handle('close', {}).catch(() => {});
  await go(`${A}/links`, 'Links'); const id = shown().id;
  w.say({ web: 'lend', tab: id }); await w.until(() => shown().lent);
  await waitFor(async () => (await svc.handle('read', {})).url?.endsWith('/links'), { timeout: 8000 });
  // the router asks the service which step is in the lent tab: the same site is, another is not. The service names the tab with its own pN id.
  const lid = (await svc.handle('view_lent', {})).lent?.tab; assert.ok(lid, 'the lent tab has an id');
  assert.equal((await svc.handle('view_lent', { url: `${A}/two` })).lent?.tab, lid, 'same site: the lent tab');
  assert.equal((await svc.handle('view_lent', { url: `${B}/two` })).lent, null, 'another site: a tab of his own');
  // with lent set (what the router passes), looking around runs with no approval and stays in the lent tab
  const in_ = { lent: lid, words: true };
  assert.equal((await svc.handle('navigate', { url: `${A}/two`, ...in_ })).status, 'ok');
  await w.until(() => shown().id === id && shown().title === 'Two');
  assert.equal((await svc.handle('back', in_)).status, 'ok'); await w.until(() => shown().title === 'Links');
  assert.equal((await svc.handle('reload', in_)).status, 'ok');
  let r = await svc.handle('read', {});
  assert.equal((await svc.handle('click', { text: 'Go on', ...in_ })).status, 'ok', 'a same-site link follows itself');
  await w.until(() => shown().id === id && shown().title === 'Two');
  // a search: type the words and submit, no approval
  assert.equal((await svc.handle('navigate', { url: `${A}/search`, ...in_ })).status, 'ok'); await w.until(() => shown().title === 'S');
  r = await svc.handle('read', {});
  assert.equal((await svc.handle('type', { ref: ref(r, 'textbox'), text: 'fireplace', ...in_ })).status, 'ok', 'typing into a search box runs');
  assert.equal((await svc.handle('click', { text: 'Search', ...in_ })).status, 'ok', 'sending a search runs');
  await w.until(() => shown().title === 'Found' && shown().id === id);
  // everything else still asks, with lent set too, and nothing of it has happened
  const asks = async (name, args, what) => assert.equal((await svc.handle(name, { ...args, ...in_ })).status, 'needs_approval', what);
  await svc.handle('navigate', { url: `${A}/links`, ...in_ }); await w.until(() => shown().title === 'Links');
  await asks('click', { text: 'Log out' }, 'a logout link');
  await asks('navigate', { url: `${A}/logout` }, 'the same as an address');
  await svc.handle('navigate', { url: `${A}/item`, ...in_ }); await w.until(() => shown().title === 'Item');
  r = await svc.handle('read', {});
  for (const [name, args] of [['click', { text: 'Like' }], ['click', { text: 'Post' }], ['click', { text: 'Pay now' }], ['click', { selector: '#icon' }], ['type', { ref: ref(r, 'textbox "Comment"'), text: 'nice' }], ['type', { ref: ref(r, 'textbox "Amount"'), text: '5' }], ['press', { key: 'Space' }]]) await asks(name, args, JSON.stringify(args));
  // his own words go to the site unasked only while the chat holds nothing private from elsewhere
  await svc.handle('navigate', { url: `${A}/search`, ...in_ }); await w.until(() => shown().title === 'S'); r = await svc.handle('read', {});
  assert.equal((await svc.handle('type', { ref: ref(r, 'textbox'), text: 'fireplace', lent: lid, words: false })).status, 'needs_approval');
  assert.equal((await svc.handle('navigate', { url: `${A}/found?q=fireplace`, lent: lid, words: false })).status, 'needs_approval');
  // back asks for that address again: the person was at the logout page before
  w.say({ web: 'go', url: `${A}/logout`, tab: id }); await w.until(() => shown().title === 'Out'); w.say({ web: 'go', url: `${A}/two`, tab: id }); await w.until(() => shown().title === 'Two');
  await waitFor(async () => (await svc.handle('read', {})).url?.endsWith('/two')); await asks('back', {}, 'back to a logout address');
  assert.equal(hits.filter((h) => h.includes('/logout')).length, 1, 'only the person went there');
  // another site: a tab of his own, and he is told
  const his = await svc.handle('navigate', { url: `${B}/two` }); assert.match(his.tab, /tab of your own/); assert.equal(shown().id, id);
  w.say({ web: 'take', tab: id }); await w.until(() => !shown().lent);
});

test('stop: what he had begun does not happen any more, and only the person lets him go on', async (t) => {
  if (skip()) { t.skip(old); return; }
  await svc.handle('navigate', { url: `${A}/slow` });
  const doing = svc.handle('click', { text: 'Later' }); await new Promise((k) => setTimeout(k, 400));
  await svc.handle('view_stop'); assert.equal((await doing).status, 'stopped');
  await new Promise((k) => setTimeout(k, 3000));
  assert.equal(w.state().tabs.find((x) => x.side === 'jarvis').title, 'Slow', 'the button never was pressed');
  for (const name of ['read', 'navigate', 'resume', 'close']) assert.equal((await svc.handle(name, { url: `${A}/` })).status, 'stopped', name);
  await svc.handle('view_resume'); assert.equal((await svc.handle('read', {})).status, 'ok');
});

test('something of JARVIS lies over the page: its place is cut out at once, a picture stands in, and the view comes back', async (t) => {
  if (skip()) { t.skip(old); return; }
  await svc.handle('close', {}); await go(`${A}/`, 'Home');
  w.say({ web: 'cover', n: 7, holes: [[400, 200, 100, 80]] });
  await w.until(() => w.heard.some((m) => m.type === 'still' && m.n === 7));
  const still = w.heard.find((m) => m.type === 'still' && m.n === 7);
  const buf = Buffer.from(still.src.split(',')[1], 'base64'); let size = null;
  for (let i = 2; i < buf.length; i += 2 + buf.readUInt16BE(i + 2)) if (buf[i + 1] >= 0xc0 && buf[i + 1] <= 0xc2) { size = [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)]; break; }
  assert.deepEqual(size, [880, 680], 'as sharp as the view');
  w.say({ web: 'covered', n: 7 }); w.say({ web: 'uncover' });
  await go(`${A}/two`, 'Two');
});

test('the channel: another program without the secret is not heard, and one with it cannot touch the person\'s tab', async (t) => {
  if (skip()) { t.skip(old); return; }
  const { port, secret } = JSON.parse(fs.readFileSync(w.link, 'utf8'));
  const talk = (first, line, n = 1) => new Promise((ok) => { const s = net.connect(port, '127.0.0.1'); let got = ''; const end = () => { s.destroy(); ok(got); }; s.on('data', (d) => { got += d; if (got.split('\n').length > n) end(); }); s.on('close', end); s.on('error', end); s.write(`${first}\n${line}\n`); });
  assert.equal(await talk('0'.repeat(64), '{"id":1,"open":true}'), '');
  const id = mine()[0].id;
  await svc.stop(); svc = null;
  for (const [method, params] of [['Runtime.evaluate', { expression: 'document.cookie' }], ['Page.captureScreenshot', {}], ['Page.navigate', { url: 'https://example.com' }]]) assert.match(await talk(secret, JSON.stringify({ id: 9, tab: id, method, params }), 2), /this tab is not JARVIS's/, method);
  const said = await talk(secret, `${JSON.stringify({ id: 9, close: id })}`, 2); assert.match(said, /"id":9/); assert.equal(mine().length, 1, 'nor close it');
});

test('the window is closed while he works: he hears it, and goes on in the hidden Chrome', async (t) => {
  if (skip()) { t.skip(old); return; }
  await svc?.stop(); svc = make(); await svc.handle('view_window');
  await svc.handle('navigate', { url: `${A}/slow` });
  const doing = svc.handle('wait', { seconds: 10 }); await new Promise((k) => setTimeout(k, 300)); w.child.kill();
  assert.match((await doing).reason, /window was closed/);
  assert.equal((await svc.handle('navigate', { url: `${A}/two` })).title, 'Two');
});
