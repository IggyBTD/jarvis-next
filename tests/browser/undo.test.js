// The Undo button on the latest step in a program: after the reply, on the desktop (both designs) and the phone, one press, what it says
// afterwards. SHOTS=1 writes pictures to docs/ui-shots/undo/. Run alone:
//   node --test --test-force-exit tests/browser/undo.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { registerComputerTools } from '../../server/core/computer-tools.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5241, URL_ = `http://localhost:${VITE_PORT}`, OUT = path.join(ROOT, 'docs', 'ui-shots', 'undo'), shots = !!process.env.SHOTS;
let rig; let api; let vite; let browser;
// a pretend agent: one kept undo, as manager.js answers it
const agent = { kept: null, n: 0, changed: false, async run(b) {
  if (b.do === 'held') return { undo: this.kept };
  if (b.do === 'act') { this.kept = { id: `d${++this.n}`, name: 'Shuffle', until: Date.now() + 600_000 }; return { did: 'Clicking Shuffle', app: 'Spotify', window: 'Spotify', list: '[1] checkbox Shuffle (on)' }; }
  if (b.do === 'undo') { this.kept = null; if (this.changed) throw new Error('it was changed since, so nothing was touched'); return { undone: true }; }
  return {};
} };
before(async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(URL_); } }); api = await startApi(rig);
  registerComputerTools(rig.router, rig.bus); rig.pc.result('desktop', async (body) => { try { return { ok: true, data: await agent.run(body) }; } catch (e) { return { ok: false, error: e.message }; } });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'silent' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  if (shots) fs.mkdirSync(OUT, { recursive: true });
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const step = () => { rig.model.script({ toolCalls: [{ name: 'computer_act', arguments: '{"do":"click","ref":1}' }] }); rig.model.script({ content: 'Shuffle is on.' }); };
// one button, on the screen, not covered, big enough to press
const seen = (page) => page.evaluate(() => { const all = [...document.querySelectorAll('.undo-btn')], b = all[0]?.getBoundingClientRect(); return { n: all.length, on: !!b && document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === all[0] && b.right <= innerWidth && b.left >= 0, h: b?.height ?? 0, what: document.querySelector('.undo-what')?.textContent, label: all[0]?.getAttribute('aria-label') }; });
async function press(page, name, say) {
  await say(); await page.waitForSelector('.undo-btn', { timeout: 10_000 }); await page.waitForTimeout(400);
  let s = await seen(page); assert.deepEqual([s.n, s.on, s.what, s.label], [1, true, 'Shuffle', 'Undo: Shuffle'], name); assert.ok(s.h >= 28);
  if (shots) await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  // the next step takes its place: one button, on the latest only
  await say(); await page.waitForFunction(() => document.querySelectorAll('li[data-tool="computer_act"]').length === 2); await page.waitForSelector('.undo-btn'); await page.waitForTimeout(300);
  assert.equal((await seen(page)).n, 1); assert.ok(await page.evaluate(() => document.querySelector('.undo-btn').closest('.steps').contains([...document.querySelectorAll('li[data-tool="computer_act"]')].at(-1))));
  agent.changed = false; await page.click('.undo-btn'); await page.waitForFunction(() => document.querySelector('.undo-what')?.textContent === 'Undone'); assert.equal((await seen(page)).n, 0);
  if (shots) await page.screenshot({ path: path.join(OUT, `${name}-undone.png`) });
  await say(); await page.waitForSelector('.undo-btn'); await page.waitForTimeout(500); agent.changed = true; await page.click('.undo-btn'); // the reply's last lines settle first
  await page.waitForFunction(() => [...document.querySelectorAll('.undo-what')].some((e) => e.textContent === 'Not undone: it was changed since, so nothing was touched')); assert.equal((await seen(page)).n, 0);
  if (shots) await page.screenshot({ path: path.join(OUT, `${name}-refused.png`) });
}

for (const [name, file, scheme] of [['nodes-dark', 'index.html', 'dark'], ['classic-light', 'classic.html', 'light']]) test(`desktop, ${name}`, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: scheme }); await page.addInitScript(([ui, url, token, theme]) => { localStorage.setItem('jarvis.ui', ui); localStorage.setItem('jarvis.theme', theme); localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [file === 'classic.html' ? 'classic' : 'nodes', api.wsUrl, api.uiToken, scheme]);
  const stop = rig.approveNext(); await page.goto(`${URL_}/${file}`); await page.waitForTimeout(1500);
  await press(page, name, async () => { step(); await page.fill('#hud-chat-input', 'click shuffle in the spotify app on my screen'); await page.press('#hud-chat-input', 'Enter'); await page.waitForTimeout(700); });
  stop(); await page.close();
});

test('phone', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark', deviceScaleFactor: 2 }); await page.goto(`${URL_}/mobile.html#token=${api.uiToken}`); await page.waitForSelector('#m-app[data-state="online"]', { timeout: 15_000 });
  const stop = rig.approveNext();
  await press(page, 'phone', async () => { step(); await page.fill('textarea', 'click shuffle in the spotify app on my screen'); await page.press('textarea', 'Enter'); if (await page.inputValue('textarea')) await page.click('#m-send'); await page.waitForTimeout(700); });
  stop(); await page.close();
});
