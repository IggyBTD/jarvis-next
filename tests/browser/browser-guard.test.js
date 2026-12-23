// Real Chromium against a local fixture site: the guardrails are enforced by the sidecar itself.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBrowserService } from '../../sidecars/browser-guard/server.js';
import { loadConfig } from '../../server/core/config.js';

const policy = loadConfig({ only: ['policy.json'] }).policy.browser;
const PAGES = {
  '/': '<h1>Home</h1><a href="/about">About us</a> <button type="button" onclick="document.title=\'clicked\'">Show more</button>',
  '/about': '<h1>About</h1>',
  '/cache': '<h1>Cache</h1><script src="/cached.js"></script>',
  '/form': '<form method="post" action="/done"><input name="q" placeholder="Search"><input type="password" name="pw"><input name="card_number"><button>Buy now</button></form>',
  '/captcha': '<h1>Checking</h1><p>Please verify you are human</p>',
  '/badge': `<h1>Sign in here</h1><iframe src="/recaptcha/api2/anchor?size=invisible" style="position:fixed;right:0;bottom:0;width:256px;height:60px"></iframe><iframe src="/recaptcha/api2/bframe" style="position:absolute;top:-9999px;width:300px;height:150px"></iframe><iframe src="/recaptcha/api2/bframe" style="visibility:hidden;width:400px;height:500px"></iframe>`,
  '/login': '<h1>Login</h1><input name="user"><iframe src="/recaptcha/api2/anchor" width="304" height="78"></iframe>',
  '/recaptcha/api2/anchor': '<button type="button" onclick="document.title=1;fetch(`/ticked`)">I am a person</button>',
  '/puzzle': `<h1>News</h1><p>${'word '.repeat(2000)}</p><iframe src="/recaptcha/api2/bframe" style="position:absolute;top:50px;width:400px;height:500px"></iframe>`,
  '/leak': '<img src="http://10.255.255.1/x.png"><script>fetch("http://169.254.169.254/latest").then(()=>document.title="leaked").catch(()=>document.title="blocked")</script><h1>Leak</h1>',
  '/done': '<h1>Submitted</h1>',
  '/abs': '<form method="post" action="/done"><input name="pw" type="password" style="position:absolute;left:100px;top:20px;width:300px;height:40px"><button style="position:absolute;left:100px;top:100px;width:200px;height:60px">Buy now</button></form>',
};
let server; let svc; let base; const hits = [];
const later = new Map(); // address -> how often its interstitial still comes
before(async () => {
  server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.url === '/hard' || (later.get(req.url) ?? 0) > 0) { later.set(req.url, later.get(req.url) - 1); res.writeHead(403, { 'content-type': 'text/html', 'cf-mitigated': 'challenge' }); return res.end(`<title>Just a moment...</title><p>Checking</p>${req.url === '/hard' ? '' : '<script>setTimeout(() => location.reload(), 700)</script>'}`); }
    if (req.url === '/kept') { const ok = /passed=1/.test(req.headers.cookie ?? ''); res.writeHead(ok ? 200 : 403, { 'content-type': 'text/html' }); return res.end(ok ? '<h1>Inside</h1>' : '<h1>Prove your humanity</h1><button style="position:absolute;left:0;top:100px;width:200px;height:60px" onclick="document.cookie=`passed=1;max-age=9999`;location.reload()">Yes</button>'); }
    if (req.url === '/no') { res.writeHead(403, { 'content-type': 'text/html' }); return res.end('<h1>Access denied</h1>'); }
    if (req.url === '/cached.js') { res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'max-age=600' }); return res.end('1'); }
    res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGES[req.url.split('?')[0]] ?? 'not found');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  svc = createBrowserService({ token: 't', policy, allowLoopback: true });
});
after(async () => { await svc?.stop(); server?.close(); });

test('navigates, reads and clicks a harmless button', async () => {
  const nav = await svc.handle('navigate', { url: `${base}/` });
  assert.equal(nav.status, 'ok');
  const read = await svc.handle('read');
  assert.match(read.text, /Home/);
  assert.equal((await svc.handle('click', { text: 'Show more' })).status, 'ok');
  assert.equal((await svc.handle('click', { text: 'About us' })).status, 'ok');
  assert.match((await svc.handle('read')).text, /About/);
});

test('private networks are refused as addresses and as subresources of a page', async () => {
  assert.equal((await svc.handle('navigate', { url: 'http://10.0.0.1/' })).status, 'refused');
  assert.equal((await svc.handle('navigate', { url: 'file:///c:/windows/win.ini' })).status, 'refused');
  await svc.handle('navigate', { url: `${base}/leak` });
  await new Promise((r) => setTimeout(r, 800));
  assert.equal((await svc.handle('read')).title, 'blocked');
});

test('password and payment fields are refused; typing asks once per site; a submit needs a bound single-use confirmation', async () => {
  await svc.handle('navigate', { url: `${base}/form` });
  assert.match((await svc.handle('type', { selector: 'input[name=pw]', text: 'x' })).reason, /never typed/);
  assert.match((await svc.handle('type', { selector: 'input[name=card_number]', text: '4111' })).reason, /never typed/);
  const first = await svc.handle('type', { selector: 'input[name=q]', text: 'hello' });
  assert.equal(first.status, 'needs_approval');
  assert.equal(first.kind, 'type');
  assert.ok(first.screenshot.length > 100);
  assert.equal((await svc.handle('confirm', { id: first.id })).status, 'ok');
  assert.equal((await svc.handle('type', { selector: 'input[name=q]', text: 'again' })).status, 'ok'); // site already approved
  assert.equal((await svc.handle('confirm', { id: first.id })).status, 'refused'); // single use

  hits.length = 0;
  const buy = await svc.handle('click', { text: 'Buy now' });
  assert.equal(buy.status, 'needs_approval');
  assert.equal(buy.kind, 'submit');
  assert.ok(!hits.some((h) => h.startsWith('POST')));
  await svc.handle('navigate', { url: `${base}/` }); // the page changed: the confirmation no longer applies
  assert.match((await svc.handle('confirm', { id: buy.id })).reason, /page changed/);
  assert.ok(!hits.some((h) => h.startsWith('POST')));

  await svc.handle('navigate', { url: `${base}/form` });
  const enter = await svc.handle('press', { key: 'Enter' }).catch(() => null);
  assert.ok(enter === null || enter.status !== 'ok' || !hits.some((h) => h.startsWith('POST')));
  const buy2 = await svc.handle('click', { text: 'Buy now' });
  assert.equal((await svc.handle('confirm', { id: buy2.id })).status, 'ok');
  assert.ok(hits.some((h) => h.startsWith('POST /done')));
  assert.match((await svc.handle('press', { key: 'Delete; rm' })).reason, /not allowed/);
});

test('a CAPTCHA pauses everything until resume', async () => {
  const r = await svc.handle('navigate', { url: `${base}/captcha` });
  assert.equal(r.status, 'captcha');
  assert.equal((await svc.handle('navigate', { url: `${base}/` })).status, 'captcha');
  assert.equal((await svc.handle('click', { text: 'x' })).status, 'captcha');
  await svc.handle('navigate', { url: `${base}/` }).catch(() => {});
  const back = await svc.handle('resume');
  assert.ok(['ok', 'captcha'].includes(back.status));
});

test('a badge, a hidden puzzle and a box on a form do not stop it; a puzzle over a page does; nobody but the person ticks', async () => {
  await svc.handle('close');
  const badge = await svc.handle('navigate', { url: `${base}/badge` });
  assert.deepEqual([badge.status, badge.check], ['ok', undefined]);
  const login = await svc.handle('navigate', { url: `${base}/login` });
  assert.equal(login.status, 'ok');
  assert.match(login.check, /Only the user/);
  const ref = /button "I am a person" \[(\w+)\]/.exec(login.page)?.[1];
  assert.ok(ref, login.page);
  assert.match((await svc.handle('click', { ref })).reason, /never clicked/);
  assert.match((await svc.handle('click', { selector: 'iframe' })).reason, /never clicked/);
  assert.ok(!hits.some((h) => h.includes('/ticked')));
  assert.equal((await svc.handle('navigate', { url: `${base}/puzzle` })).status, 'captcha');
});

test('an interstitial that lets one through is waited for; one that stays is a check, and that site is not asked again', async () => {
  const site = base.replace('127.0.0.1', 'localhost'), s = createBrowserService({ policy, allowLoopback: true });
  try {
    later.set('/soon', 1);
    const soon = await s.handle('navigate', { url: `${site}/soon` });
    assert.equal(soon.status, 'ok', JSON.stringify(soon));
    assert.doesNotMatch(soon.title, /moment/);
    assert.match((await s.handle('navigate', { url: `${site}/no` })).answered, /403.*another source/);
    assert.equal((await s.handle('navigate', { url: `${site}/hard` })).status, 'captcha');
    hits.length = 0;
    assert.equal((await s.handle('navigate', { url: `${site}/` })).status, 'captcha');
    assert.deepEqual(hits, [], 'the site is not asked');
    assert.equal((await s.handle('navigate', { url: `${base}/` })).status, 'ok', 'another source is fine');
    assert.equal(s.state().paused, false);
    assert.equal((await s.handle('tabs', { do: 'list' })).tabs.length, 2, 'the check stays open for the person');
    assert.equal((await s.handle('navigate', { url: `${site}/` })).status, 'captcha');
    await s.handle('close');
    assert.equal((await s.handle('navigate', { url: `${site}/hard` })).status, 'captcha');
    await s.handle('close'); hits.length = 0;
    assert.equal((await s.handle('navigate', { url: `${site}/hard` })).status, 'captcha');
    assert.deepEqual(hits.filter((h) => h.includes('hard')), [], 'twice is enough');
  } finally { await s.stop(); }
});

test('a check the person has passed is remembered after a restart, and the person\'s side uses the cache of Chrome', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-check-')), mk = () => createBrowserService({ policy, allowLoopback: true, profiles: dir, workspace: dir, downloads: dir });
  let s = mk();
  try {
    assert.equal((await s.handle('view_navigate', { url: `${base}/kept` })).status, 'captcha');
    await s.handle('view_click', { x: 50, y: 130 });
    assert.equal((await s.handle('view_navigate', { url: `${base}/kept` })).status, 'ok');
    hits.length = 0;
    assert.equal((await s.handle('view_navigate', { url: `${base}/hard` })).status, 'ok', 'the person sees an interstitial for themself');
    for (const p of ['?a', '?b']) await s.handle('view_navigate', { url: `${base}/cache${p}` });
    assert.equal(hits.filter((h) => h === 'GET /cached.js').length, 1);
    await s.stop(); s = mk();
    assert.equal((await s.handle('view_navigate', { url: `${base}/kept` })).status, 'ok');
  } finally { await s.stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('the person driving the view is not challenged and can type anywhere, on a page of their own', async () => {
  assert.equal((await svc.handle('view_navigate', { url: `${base}/abs` })).status, 'ok'); // the model is still paused by the test before: the view is apart
  hits.length = 0;
  // a click at coordinates on a submit button goes through: the person is the approver
  assert.equal((await svc.handle('view_click', { x: 150, y: 40 })).status, 'ok');
  assert.equal((await svc.handle('view_type', { text: 'hunter2' })).status, 'ok');
  assert.equal((await svc.handle('view_press', { key: 'Delete; rm' })).status, 'refused');
  assert.equal((await svc.handle('view_click', { x: 150, y: 130 })).status, 'ok');
  for (let i = 0; i < 60 && !hits.some((h) => h.startsWith('POST /done')); i++) await new Promise((r) => setTimeout(r, 50)); // the post can land just after the click returns
  assert.ok(hits.some((h) => h.startsWith('POST /done')));
  assert.equal((await svc.handle('view_scroll', { dy: 99999 })).status, 'ok');
  assert.equal((await svc.handle('view_navigate', { url: 'http://10.0.0.1/' })).status, 'refused'); // private networks stay blocked for people too
  assert.equal((await svc.handle('view_navigate', { url: `${base}/captcha` })).status, 'captcha');
  // since F4-3 the view is its own context: the person's CAPTCHA pauses nothing of the model's, and the person cannot act in the
  // model's page; the model's own pause (left by the test before) ends with resume or close
  assert.equal((await svc.handle('click', { text: 'x' })).status, 'captcha');
  assert.equal((await svc.handle('screenshot')).status, 'ok'); // looking is always allowed
  assert.equal((await svc.handle('close')).status, 'ok');
  assert.equal((await svc.handle('navigate', { url: `${base}/` })).status, 'ok');
  assert.equal((await svc.handle('click', { text: 'Show more' })).status, 'ok');
  assert.equal((await svc.handle('view_state')).url, `${base}/captcha`, 'the page of the person is where they left it');
});
