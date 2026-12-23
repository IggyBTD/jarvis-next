// The panel's Browser tab with everything real behind it: the picture stream, the mouse and the keys, tabs, lists, questions, files, downloads,
// and JARVIS working in a tab of its own that the person can watch and take over.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { tmpDir, rmDir, waitFor } from '../helpers.js';
import { ROOT, loadConfig } from '../../server/core/config.js';
import { createBrowserService, createBrowserServer } from '../../sidecars/browser-guard/server.js';

const VITE_PORT = 5186, SHOTS = process.env.SHOTS_DIR, TOKEN = 't'.repeat(64);
const css = '<style>body{margin:0;font:16px sans-serif}*{box-sizing:border-box}.a{position:absolute;left:20px;width:240px;height:40px}</style>';
const PAGES = {
  '/': `${css}<title>Home</title><input id=q class=a style="top:20px" oninput="document.title='typed '+value" onkeydown="if(event.key==='Enter')document.title='sent '+value"><button class=a style="top:80px" ondblclick="document.title='double'" onclick="document.title='clicked'">Press</button><a class=a style="top:140px" target=_blank href="/two">Second page</a><select id=s class=a style="top:200px" onchange="document.title='chose '+value"><option>One</option><option>Two</option><option>Three</option></select><button class=a style="top:260px" onclick="document.title='said '+confirm('Delete it?')">Ask</button><input type=file id=f class=a style="top:320px" onchange="document.title='file '+files[0].name"><a class=a style="top:380px" href="/file" download>Get the file</a><div style="height:3000px"></div>`,
  '/two': `${css}<title>Two</title><h1>Second</h1>`,
  // small text and a one pixel line, and a corner that never rests
  '/sharp': `${css}<title>Sharp</title><div style="font:12px sans-serif">${'The quick brown fox 0123456789<br>'.repeat(8)}</div><i style="display:block;height:1px;background:#000"></i><button class=a style="top:150px" onclick="document.title='hit'">Hit</button><select class=a style="top:200px"><option>One</option></select><b style="position:fixed;right:6px;bottom:6px;width:30px;height:30px;background:#0a0;animation:a .5s infinite alternate linear"></b><style>@keyframes a{to{transform:translateX(-60px)}}</style>`,
  '/login': `${css}<title>Sign in</title><input type=password id=p class=a style="top:20px" oninput="document.title='pw '+value.length">`,
};
let rig, api, vite, browser, page, dir, site, base, svc, side, sidePort;
const errors = [];
const call = async (name, body, signal) => { const r = await fetch(`http://127.0.0.1:${sidePort}/${name}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${TOKEN}` }, body: body && JSON.stringify(body), signal }); return r; };
before(async () => {
  dir = tmpDir('pbrowser');
  site = http.createServer((q, r) => { if (q.url === '/file') { r.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="notes.txt"' }); r.end('hello'); return; } r.writeHead(200, { 'content-type': 'text/html' }); r.end(PAGES[q.url.split('?')[0]] ?? '<title>none</title>'); });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${site.address().port}`;
  svc = createBrowserService({ policy: loadConfig({ only: ['policy.json'] }).policy.browser, allowLoopback: true, downloads: path.join(dir, 'dl'), workspace: dir });
  side = createBrowserServer({ token: TOKEN, service: svc }); await new Promise((ok) => side.listen(0, '127.0.0.1', ok)); sidePort = side.address().port;
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  const browserView = { stream: async (signal) => (await call('view_stream', null, signal)).body, act: async ({ type, ...a }) => (await call(`view_${type}`, a)).json(), shot: async () => null };
  api = await startApi(rig, { browserView });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await browser.newPage({ viewport: { width: 1600, height: 900 }, colorScheme: 'dark' }); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [api.wsUrl, api.uiToken]);
  await page.goto(`http://localhost:${VITE_PORT}/index.html`);
  await page.waitForSelector('#target-switch:not([hidden])');
  await page.click('#ws-add'); await page.click('[data-open="browser"]');
  await page.waitForSelector('.bw-url');
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); side?.closeAllConnections?.(); side?.close(); await svc?.stop(); site?.close(); if (dir) rmDir(dir); });
const tabs = () => page.locator('.bw-tab').evaluateAll((l) => l.map((t) => `${t.dataset.side}${t.getAttribute('aria-selected') === 'true' ? '*' : ''} ${t.querySelector('.bw-name').textContent}`));
const titled = (re) => waitFor(async () => re.test((await tabs()).join('|')), 8000).catch(async () => { throw new Error(`no tab like ${re}: ${await tabs()}`); });
const press = async (x, y, o) => { const b = await page.locator('.bw-canvas').boundingBox(); const s = await page.evaluate(() => document.querySelector('.bw-canvas').getBoundingClientRect().width / document.querySelector('.bw-stage').clientWidth); await page.mouse.click(b.x + x * s, b.y + y * s, o); };
const go = async (url) => { await page.fill('.bw-url', url); await page.press('.bw-url', 'Enter'); };
const shot = (n) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${n}.png`) }) : null);

test('an address opens and is drawn; the mouse and the keys reach the page', async () => {
  await shot('b-empty');
  await go(`${base}/`); await titled(/you\* Home/);
  await page.waitForSelector('.bw-canvas[data-on="1"]');
  await press(100, 40); await page.keyboard.type('hello world'); await titled(/typed hello world/);
  await page.keyboard.press('Control+a'); await page.keyboard.type('new'); await titled(/typed new$/);
  await page.keyboard.press('Enter'); await titled(/sent new/);
  await press(100, 100); await titled(/clicked/);
  await page.waitForTimeout(600); await press(100, 100, { clickCount: 2 }); await titled(/double/);
  assert.equal(await page.inputValue('.bw-url'), `${base}/`);
  await shot('b-page');
});

test('the page has the size of the room it has, and it is sharp once it rests', async () => {
  await waitFor(async () => page.evaluate(() => { const c = document.querySelector('.bw-canvas'), s = document.querySelector('.bw-stage'); return Math.abs(c.width / c.height - s.clientWidth / s.clientHeight) < 0.02; }));
});

test('a choice list and a question of the page are drawn by the panel', async () => {
  await press(100, 220); await page.waitForSelector('.bw-pop'); await shot('b-list');
  assert.deepEqual(await page.locator('.bw-pop button').allTextContents(), ['One', 'Two', 'Three']);
  await page.click('.bw-pop button >> text=Three'); await titled(/chose Three/);
  await press(100, 280); await page.waitForSelector('.bw-ask'); assert.match(await page.textContent('.bw-ask'), /Delete it\?/); await shot('b-ask');
  await page.click('.bw-ask .primary'); await titled(/said true/);
});

test('copy and paste go through the clipboard of this computer', async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await press(100, 40); await page.keyboard.press('Control+a'); await page.keyboard.type('copy me'); await titled(/typed copy me/);
  await page.keyboard.press('Control+a'); await page.keyboard.press('Control+c');
  await waitFor(async () => (await page.evaluate(() => navigator.clipboard.readText())) === 'copy me');
  await page.evaluate(() => navigator.clipboard.writeText('pasted ñ')); await page.keyboard.press('Control+v'); await titled(/typed pasted ñ/);
});

test('a file goes to a page that asks for one, and a download lands in the downloads folder', async () => {
  fs.writeFileSync(path.join(dir, 'pic.txt'), 'x');
  const [c] = await Promise.all([page.waitForEvent('filechooser'), press(60, 340)]);
  await c.setFiles(path.join(dir, 'pic.txt')); await titled(/file pic\.txt/);
  await press(60, 390); await waitFor(() => fs.existsSync(path.join(dir, 'dl', 'notes.txt')));
});

test('a link to a new window is a new tab; tabs switch and close', async () => {
  await press(60, 150); await titled(/you\* Two/); assert.equal((await tabs()).length, 2);
  await page.locator('.bw-label').first().click(); await titled(/you\* (?!Two)/);
  await page.locator('.bw-tab', { hasText: 'Two' }).hover(); await page.locator('.bw-tab', { hasText: 'Two' }).locator('.t-x').click();
  await waitFor(async () => (await tabs()).length === 1);
});

test('JARVIS works in a tab of its own, seen live; the person can take it over', async () => {
  const r = await svc.handle('navigate', { url: `${base}/login` }); assert.equal(r.status, 'ok');
  await titled(/you\* .*jarvis Sign in/); // it never takes the person's page away
  await page.locator('.bw-tab[data-side="jarvis"] .bw-label').click(); await titled(/jarvis\* Sign in/);
  await page.waitForSelector('.bw-canvas[data-on="1"]');
  const k = await page.evaluate(() => { const c = document.querySelector('.bw-canvas').getBoundingClientRect(); return { s: c.width / 720, x: c.x, y: c.y }; });
  await page.mouse.click(k.x + 100 * k.s, k.y + 40 * k.s); await page.keyboard.type('secret'); await titled(/jarvis\* pw 6/);
  await shot('b-jarvis');
  assert.equal(await page.locator('.bw-hand').isVisible(), false);
});

test('a tab can be given to JARVIS, and closing the tab of the panel stops the picture', async () => {
  await page.locator('.bw-tab[data-side="you"] .bw-label').first().click(); await titled(/you\*/);
  await page.click('.bw-hand'); await titled(/jarvis\* Home/);
  await page.click('#ws-tabs .ws-tab[data-id="overview"] .ws-label, #ws-tabs .ws-tab[data-id="overview"]');
  await page.waitForTimeout(300);
  await page.click('#ws-tabs .ws-tab[data-id="browser"]'); await page.waitForSelector('.bw-canvas[data-on="1"]');
  assert.deepEqual(errors, []);
});

test('zoomed, with a corner that never rests: one pixel of the picture is one pixel of the screen, and the mouse still lands', async () => {
  const zoom = async (z) => page.evaluate((v) => { document.documentElement.style.zoom = v; document.dispatchEvent(new CustomEvent('jarvis:zoom')); }, String(z));
  await page.locator('.bw-tab[data-side="you"] .bw-label').first().click(); await titled(/you\*/);
  for (const z of [1.3, 0.8, 2, 1]) {
    await zoom(z); await go(`${base}/sharp`); await titled(/you\* Sharp/); await page.waitForTimeout(1500);
    await waitFor(() => page.evaluate((v) => Math.abs(document.querySelector('.bw-canvas').width - document.querySelector('.bw-stage').clientWidth * v) <= 1.5, z), 8000).catch(() => {});
    const g = await page.evaluate(() => { const c = document.querySelector('.bw-canvas'), s = document.querySelector('.bw-stage'); return { w: s.clientWidth, h: s.clientHeight, cw: c.width, ch: c.height, pic: c.toDataURL().split(',')[1] }; });
    assert.ok(Math.abs(g.cw - g.w * z) <= 1.5 && Math.abs(g.ch - g.h * z) <= 1.5, `zoom ${z}: picture ${g.cw}x${g.ch} for ${g.w}x${g.h}`);
    // the same page opened directly at that size; only the lines of text and the rule are compared, above what moves
    const own = await browser.newPage({ viewport: { width: g.w, height: g.h }, deviceScaleFactor: z, colorScheme: 'dark' });
    await own.goto(`${base}/sharp`); const real = (await own.screenshot()).toString('base64'); await own.close();
    const bad = await page.evaluate(async ([a, b, rows]) => { const load = async (d) => { const m = await createImageBitmap(await (await fetch(`data:image/png;base64,${d}`)).blob()); const x = new OffscreenCanvas(m.width, m.height).getContext('2d'); x.drawImage(m, 0, 0); return x.getImageData(0, 0, Math.min(200, m.width), rows).data; }; const p = await load(a), q = await load(b); let n = 0; for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] + p[i + 1] + p[i + 2] - q[i] - q[i + 1] - q[i + 2]) > 192) n++; return (100 * n) / (p.length / 4); }, [g.pic, real, Math.round(125 * z)]);
    assert.ok(bad < 2, `zoom ${z}: ${bad.toFixed(1)} % of the pixels differ`); // by brightness: the colour fringes of text differ from run to run
    await press(60, 220); await page.waitForSelector('.bw-pop'); await page.keyboard.press('Escape'); await page.waitForSelector('.bw-pop', { state: 'detached' });
    await press(100, 60, { button: 'right' }); await page.waitForSelector('.bw-pop'); // the menu opens where the button was pressed
    const off = await page.evaluate((v) => { const c = document.querySelector('.bw-canvas').getBoundingClientRect(), p = document.querySelector('.bw-pop').getBoundingClientRect(); return Math.hypot(p.x - c.x - 100 * v, p.y - c.y - 60 * v); }, z);
    assert.ok(off < 3, `zoom ${z}: menu ${off.toFixed(1)} px off`); await page.keyboard.press('Escape'); await page.waitForSelector('.bw-pop', { state: 'detached' });
    await press(250, 185); await titled(/you\* hit/); // near the corner of the button, where a wrong scale misses
  }
  assert.deepEqual(errors, []);
});
