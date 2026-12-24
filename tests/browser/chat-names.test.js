// A name the model gives (server/core/chat-names.js) reaches the header and the list of every open window and the phone at once.
// Real Chrome against the fake model and server. SHOTS=<folder> writes pictures there.
// Run alone: node --test tests/browser/chat-names.test.js (UI_PAGE=classic.html for the other design)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { createNamer } from '../../server/core/chat-names.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5304;
const PAGE = process.env.UI_PAGE ?? 'index.html';
const BASE = `http://localhost:${VITE_PORT}`;
let rig; let api; let vite; let browser; const errors = [];

before(async () => {
  rig = await makeRig({ announce: true, edit: (f) => { f['machines.json'].server.origins.push(BASE); } });
  rig.model.native.loaded.set('ternary-bonsai-2.5-27b', 98304);
  rig.model.setDefault((body) => (String(body.messages[0].content).startsWith('You give a saved chat') ? { content: 'Christmas fireplace videos', delayMs: 100 } : { content: 'Certainly, sir.' }));
  createNamer({ llm: rig.llm, queue: rig.queue, conversations: rig.conversations, bus: rig.bus });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'error' }); // the phone page talks to its own origin
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

async function open() {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' })).newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(([s, ui]) => {
    localStorage.setItem('jarvis.ui', ui);
    localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, ...s }));
  }, [{ url: api.wsUrl, token: api.uiToken }, PAGE === 'classic.html' ? 'classic' : 'nodes']);
  await p.goto(`${BASE}/${PAGE}`);
  await p.waitForSelector('#target-switch[data-link="on"]', { timeout: 30000 });
  return p;
}
const header = (p, name) => p.waitForFunction((n) => document.getElementById('chat-title')?.textContent.trim() === n, name, { timeout: 8000 });
const listed = (p, name) => p.waitForSelector(`#chat-list .chat-item:has-text("${name}")`, { timeout: 8000 });
const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, name) }); };

test('the new name shows in the header and the list here, in a second window and on the phone', async () => {
  const one = await open();
  const two = await open();
  const phone = await (await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'dark' })).newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(`${BASE}/mobile.html#token=${api.uiToken}`);
  await phone.waitForSelector('#m-app[data-state="online"]', { timeout: 15000 });

  await phone.fill('#m-input', 'open youtube for fireplace videos please');
  await phone.dispatchEvent('#m-send', 'click');
  await phone.waitForFunction(() => document.getElementById('m-title-main').textContent === 'Christmas fireplace videos', null, { timeout: 8000 });
  await listed(one, 'Christmas fireplace videos');
  await listed(two, 'Christmas fireplace videos');
  await shot(phone, `names-phone.png`);

  rig.model.setDefault((body) => (String(body.messages[0].content).startsWith('You give a saved chat') ? { content: 'Gmail check', delayMs: 100 } : { content: 'Certainly, sir.' }));
  await one.fill('#hud-chat-input', 'check my gmail');
  await one.press('#hud-chat-input', 'Enter');
  await header(one, 'Gmail check');
  await listed(one, 'Gmail check');
  await listed(two, 'Gmail check');
  await shot(one, `names-${PAGE.replace('.html', '')}.png`);

  // a name typed with /rename is kept by the server and left alone
  await one.fill('#hud-chat-input', '/rename My mail');
  await one.press('#hud-chat-input', 'Enter');
  await listed(two, 'My mail');
  for (const text of ['anything new', 'and now']) {
    await one.fill('#hud-chat-input', text);
    await one.press('#hud-chat-input', 'Enter');
    await one.waitForFunction((t) => [...document.querySelectorAll('#chat-output .chat-line.user')].some((l) => l.textContent.includes(t)), text);
    await one.waitForSelector('#dock-stop', { state: 'hidden' });
  }
  await header(one, 'My mail');
  assert.deepEqual(errors, []);
});
