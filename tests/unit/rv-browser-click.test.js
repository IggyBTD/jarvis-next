// From the review of 2026-12-29 (docs/decisions.md, RV).
// The browser guard judges the button an element sits in, any clickable element by its words, and a yes holds only for the
// element that was shown. Runs a real Chromium where there is one, on ports of its own.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { createBrowserService } from '../../sidecars/browser-guard/server.js';
import { loadConfig } from '../../server/core/config.js';

const policy = loadConfig({ only: ['policy.json'] }).policy.browser;
const hit = (w) => `onclick="document.title='${w}'"`;
const PAGES = {
  '/span': '<form action="/done" method="post"><button><span id="in">Pay now</span></button></form>',
  '/outside': `<button type="button" ${hit('did')}><span id="in">Delete account</span></button>`,
  '/div': '<div id="in">Delete account</div>',
  '/menu': `<div role="menuitem" tabindex="0" id="in" ${hit('did')}>Delete</div>`,
  '/summary': '<details><summary id="in">Unsubscribe</summary>x</details>',
  '/wrap': `<div id="in" style="width:200px"><button type="button" style="width:200px" ${hit('did')}>Transfer 500</button></div>`,
  '/icon': `<button type="button" aria-label="Delete" ${hit('did')}><svg id="in" width="20" height="20"></svg></button>`,
  '/label': '<form action="/done" method="post"><input type="submit" id="s" hidden><label for="s" id="in">Go</label></form>',
  '/harmless': `<button type="button" ${hit('did')}><span id="in">Show more</span></button>`,
  '/swap': `<div id="box"><button type="button" ${hit('old')}>Buy now</button></div>`,
  '/done': '<title>Done</title>',
};
let server; let svc; let base; let have = true;
before(async () => {
  server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGES[req.url.split('?')[0]] ?? 'x'); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  svc = createBrowserService({ token: 't', policy, allowLoopback: true });
  try { await svc.handle('navigate', { url: `${base}/done` }); } catch (e) { if (!/no browser/.test(e.message)) throw e; have = false; }
});
after(async () => { await svc?.stop(); server?.close(); });

for (const page of ['span', 'outside', 'div', 'menu', 'summary', 'wrap', 'icon', 'label']) {
  test(`a click that commits something asks first: ${page}`, async (t) => {
    if (!have) return t.skip('no browser here');
    await svc.handle('navigate', { url: `${base}/${page}` });
    const r = await svc.handle('click', { selector: '#in' });
    assert.equal(r.status, 'needs_approval', JSON.stringify(r).slice(0, 300));
  });
}

test('a harmless button asks nobody, from the span inside it too', async (t) => {
  if (!have) return t.skip('no browser here');
  await svc.handle('navigate', { url: `${base}/harmless` });
  const r = await svc.handle('click', { selector: '#in' });
  assert.deepEqual([r.status, r.title], ['ok', 'did']);
});

// the page changes what is behind the selector between the question and the yes
const change = async (js) => {
  PAGES['/swap2'] = `${PAGES['/swap']}<script>setTimeout(()=>{${js}},900)</script>`;
  await svc.handle('navigate', { url: `${base}/swap2` });
  const q = await svc.handle('click', { selector: '#box button' });
  assert.equal(q.status, 'needs_approval', JSON.stringify(q).slice(0, 300));
  await new Promise((r) => setTimeout(r, 1300));
  const r = await svc.handle('confirm', { id: q.id });
  return { r, title: (await svc.handle('read')).title };
};

test('a yes does not press another button put behind the same selector', async (t) => {
  if (!have) return t.skip('no browser here');
  const { r, title } = await change(`document.getElementById('box').innerHTML='<button type=button onclick="document.title=\\'new\\'">Buy now</button>'`);
  assert.equal(r.status, 'refused', JSON.stringify(r).slice(0, 300));
  assert.notEqual(title, 'new');
});

test('a yes does not press a button whose words changed', async (t) => {
  if (!have) return t.skip('no browser here');
  const { r, title } = await change("document.querySelector('#box button').textContent='Buy ten'");
  assert.equal(r.status, 'refused', JSON.stringify(r).slice(0, 300));
  assert.notEqual(title, 'old');
});

test('a yes still presses the button that was shown', async (t) => {
  if (!have) return t.skip('no browser here');
  const { r, title } = await change('');
  assert.equal(r.status, 'ok', JSON.stringify(r).slice(0, 300));
  assert.equal(title, 'old');
});
