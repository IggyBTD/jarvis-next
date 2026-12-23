// The icon of the site JARVIS is on (sidecars/browser-guard/site-icon.js, src/core/site-icons.js): from the site itself, through the guard, for his
// side only, and in the app while the Browser tab was never opened.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT, loadConfig } from '../../server/core/config.js';
import { createBrowserService } from '../../sidecars/browser-guard/server.js';
import { rank } from '../../sidecars/browser-guard/site-icon.js';

const VITE_PORT = 5185;
const policy = loadConfig({ only: ['policy.json'] }).policy.browser;
const hits = [];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), PNG = `data:image/png;base64,${png.toString('base64')}`;
const link = (href) => `<link rel="shortcut icon" sizes="64x64" href="${href}">`;
// what each site (by its name) has in its page, and what it answers for its icons
const SITES = {
  'www.tag.test': { head: '<link rel=icon sizes=16x16 href=/small.png><link rel=icon sizes=64x64 href=/good.png>', '/good.png': [200, 'image/png', png], '/small.png': [200, 'image/png', Buffer.from('small')] },
  'plain.test': { '/favicon.ico': [200, 'image/x-icon', png] },
  'large.test': { head: link('/large.png'), '/large.png': [200, 'image/png', Buffer.alloc(64 * 1024 + 1)] },
  'type.test': { head: link('/page.png'), '/page.png': [200, 'text/html', png] },
  'hop.test': { head: link('/hop'), '/hop': [302, 'http://plain.test:PORT/favicon.ico'] },
  'inside.test': { head: link('/hop'), '/hop': [302, 'http://127.0.0.2:PORT/secret.png'], '/favicon.ico': [302, 'http://router.test:PORT/secret.png'] },
  'script.test': { head: link('javascript:alert(1)') + link('file:///c:/windows/win.ini') + link('data:text/html,hi') },
  'inline.test': { head: link(PNG) },
  'mine.test': { '/favicon.ico': [200, 'image/png', png] },
  'router.test': {}, '127.0.0.2': {},
};
let site, port, svc, rig, api, vite, browser, app;
const errors = [];
const url = (host) => `http://${host}:${port}/`;
const visit = async (host) => { assert.equal((await svc.handle('navigate', { url: url(host) })).status, 'ok'); return waitFor(async () => { const s = await svc.handle('view_site'); return !s.loading && s; }, 8000); };
before(async () => {
  site = http.createServer((q, r) => {
    const host = q.headers.host.split(':')[0], s = SITES[host] ?? {}, a = s[q.url];
    hits.push(`${host}${q.url}${q.headers.cookie ? ' cookie' : ''}`);
    if (a?.[0] === 302) { r.writeHead(302, { location: a[1].replace('PORT', port) }); r.end(); return; }
    if (a) { r.writeHead(a[0], { 'content-type': a[1] }); r.end(a[2]); return; }
    if (q.url !== '/') { r.writeHead(q.url.startsWith('/secret') ? 200 : 404, { 'content-type': 'image/png' }); r.end(png); return; }
    r.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'who=jarvis', 'content-security-policy': "default-src 'none'" }); r.end(`<title>${host}</title>${s.head ?? ''}<h1>Hi</h1>`);
  });
  await new Promise((ok) => site.listen(0, '0.0.0.0', ok)); port = site.address().port;
  // the fixture is on this computer: the names below stand for public sites, router.test for one that answers with a private address
  svc = createBrowserService({ policy: { ...policy, denyDomains: [...policy.denyDomains, '127.0.0.2'] }, allowLoopback: true, resolve: async (h) => (h === 'router.test' ? [{ address: '192.168.1.1' }] : h in SITES ? [{ address: '127.0.0.1' }] : []) });
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); await svc?.stop(); site?.closeAllConnections?.(); site?.close(); });

test('the order: a drawing or about 64 px, the one for phones, a small one, /favicon.ico', () => {
  const l = (rel, sizes, href, type = '') => ({ rel, sizes, href, type });
  assert.deepEqual(rank([l('icon', '16x16', 's16'), l('apple-touch-icon', '180x180', 'apple'), l('mask-icon', '', 'mask'), l('icon', '192x192', 's192')], 'o'), ['s192', 'apple', 's16', 'o/favicon.ico']);
  assert.equal(rank([l('icon', '64x64', 's64'), l('icon', 'any', 'x.svg', 'image/svg+xml')], 'o')[0], 'x.svg');
});

test('from the page\'s link, past its CSP, without a cookie, and once per site', async () => {
  assert.equal((await svc.handle('view_site')).host, null, 'no page yet');
  assert.deepEqual(await visit('www.tag.test'), { status: 'ok', host: `tag.test:${port}`, icon: PNG, loading: false });
  await visit('www.tag.test');
  assert.deepEqual(hits.filter((h) => /png|ico/.test(h)), ['www.tag.test/good.png']);
});

test('from /favicon.ico, from the page itself, and after a redirect to an allowed address', async () => {
  assert.match((await visit('plain.test')).icon, /^data:image\/x-icon;base64,/);
  assert.equal((await visit('inline.test')).icon, PNG);
  assert.match((await visit('hop.test')).icon, /^data:image\/x-icon;base64,/);
});

test('too large, not a picture, or not a web address: none', async () => {
  for (const h of ['large.test', 'type.test', 'script.test']) assert.equal((await visit(h)).icon, null, h);
});

test('a redirect to a private or denied address is refused, and nothing reaches it', async () => {
  assert.equal((await visit('inside.test')).icon, null);
  assert.ok(hits.includes('inside.test/hop') && hits.includes('inside.test/favicon.ico'), 'both were tried');
  assert.equal(hits.some((h) => /secret/.test(h)), false);
});

test('the proxy alone refuses it too, when the first check would let it pass', async () => {
  const { createPinProxy } = await import('../../sidecars/browser-guard/pin-proxy.js'), { createSiteIcons } = await import('../../sidecars/browser-guard/site-icon.js');
  const pin = await createPinProxy({ allowLoopback: true, resolve: async (h) => [{ address: h === 'router.test' ? '192.168.1.1' : '127.0.0.1' }] });
  try {
    const page = { url: () => url('inside.test'), waitForLoadState: async () => {}, evaluate: async () => ({ origin: url('inside.test').slice(0, -1), links: [{ rel: 'icon', sizes: '', type: '', href: `http://router.test:${port}/secret.png` }] }) };
    const of = createSiteIcons({ allowed: async () => true, pin: () => pin });
    assert.equal((await waitFor(() => { const s = of(page); return !s.loading && s; }, 8000)).icon, null);
    assert.equal(hits.some((h) => /^router\.test/.test(h)), false);
  } finally { await pin.close(); }
});

test('the person\'s side is never told', async () => {
  await visit('plain.test');
  assert.equal((await svc.handle('view_navigate', { url: url('mine.test') })).status, 'ok');
  await new Promise((k) => setTimeout(k, 500));
  assert.equal((await svc.handle('view_site')).host, `plain.test:${port}`);
  assert.equal(hits.includes('mine.test/favicon.ico'), false);
});

test('it reaches the app with the Browser tab closed, and is not sent twice', async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  const asked = [];
  const browserView = { act: async () => ({}), shot: async () => null, site: async (have) => { const s = await svc.handle('view_site'); const o = { host: s.host, icon: s.host !== have ? s.icon : null, loading: s.loading }; asked.push(!!o.icon); return o; } };
  api = await startApi(rig, { browserView });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  app = await browser.newPage(); app.setDefaultTimeout(8000); app.on('pageerror', (e) => errors.push(e.message));
  await app.addInitScript(([u, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url: u, token })); }, [api.wsUrl, api.uiToken]);
  await app.goto(`http://localhost:${VITE_PORT}/index.html`);
  await app.waitForSelector('#target-switch:not([hidden])');
  await app.evaluate(async () => { const m = await import('/src/core/site-icons.js'); window.heard = []; m.onSiteIcon((h) => window.heard.push(h)); window.icons = m; });
  const convId = await app.evaluate(() => localStorage.getItem('jarvis.server.conv'));
  const tool = (type) => rig.bus.publish(type, { convId, name: 'browser_navigate', args: {}, ok: true });
  assert.equal(await app.evaluate(() => window.icons.modelSite()), null);
  assert.equal((await svc.handle('navigate', { url: url('www.tag.test') })).status, 'ok');
  tool('tool.result');
  await app.waitForFunction(() => window.heard.length === 1);
  assert.deepEqual(await app.evaluate(() => [window.icons.modelSite(), window.icons.siteIcon(window.heard[0]), window.icons.siteIcon('other.test'), window.heard]), [`tag.test:${port}`, PNG, null, [`tag.test:${port}`]]);
  assert.equal(await app.locator('.bw-url').count(), 0, 'the Browser tab was never opened');
  tool('tool.call'); await waitFor(() => asked.length >= 2, 4000);
  assert.deepEqual(asked.filter(Boolean), [true]);
  assert.deepEqual(errors, []);
});
