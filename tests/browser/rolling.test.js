// Work going on is said in one way: the rolling highlight (src/ui/working.css), on the phone and the desktop, in both designs. While JARVIS works
// nothing else loops, when he is done nothing does, and with reduced motion nothing ever does. SHOTS=1 writes docs/ui-shots/rolling/. Run alone:
//   node --test --test-force-exit tests/browser/rolling.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { ROOT } from '../../server/core/config.js';
import { registerTaskList } from '../../server/core/task-list.js';

const PORT = 5246, URL_ = `http://localhost:${PORT}`, OUT = path.join(ROOT, 'docs/ui-shots/rolling'), shots = !!process.env.SHOTS;
let rig; let api; let vite; let browser;
before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(URL_); } }); registerTaskList(rig.router);
  rig.pc.result('find_files', () => ({ ok: true, data: { files: ['Physics/worksheet-3.pdf', 'Physics/worksheet-4.pdf'] } }));
  rig.pc.result('open_app', () => ({ ok: false, error: 'no program with that name' }));
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true })); if (shots) fs.mkdirSync(OUT, { recursive: true });
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const list = (n) => ({ name: 'set_tasks', arguments: { title: 'Physics', tasks: ['Find it', 'Read it', 'Compare it', 'Check it', 'Sum it up'].map((text, i) => ({ text, status: i < n ? 'done' : i === n ? 'doing' : 'todo' })) } });
// everything on the page that repeats without an end, by the name of its animation, and what it is on
const loops = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getTiming().iterations === Infinity).map((a) => [a.animationName, a.effect.target.className || a.effect.target.id]));

for (const [name, file, scheme, calm] of [['nodes-dark', 'index', 'dark'], ['nodes-light', 'index', 'light'], ['classic', 'classic', 'dark'], ['phone', 'mobile', 'dark'], ['calm', 'index', 'dark', true]]) test(`${name}: one highlight while it works, nothing after`, async () => {
  const phone = file === 'mobile', opt = { colorScheme: scheme, reducedMotion: calm ? 'reduce' : 'no-preference' }, ctx = await browser.newContext(phone ? { ...devices['iPhone 15'], ...opt } : { viewport: { width: 1280, height: 800 }, ...opt }), page = await ctx.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  if (phone) { await page.goto(`${URL_}/mobile.html#token=${api.uiToken}`); await page.waitForSelector('#m-app[data-state="online"]', { timeout: 15_000 }); } else {
    await page.addInitScript(([url, token, ui, theme]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.ui', ui); localStorage.setItem('jarvis.theme', theme); }, [api.wsUrl, api.uiToken, file === 'index' ? 'nodes' : 'classic', scheme]);
    await page.goto(`${URL_}/${file}.html`); await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15_000 }); await page.keyboard.press('Control+Shift+O');
  }
  rig.model.script({ reasoning: 'Let me see. '.repeat(30), chunk: 6, delayMs: 40, toolCalls: [list(0), { name: 'get_volume', arguments: {} }, { name: 'get_volume', arguments: {} }, { name: 'open_app', arguments: { app: 'notes' } }, { name: 'open_app', arguments: { app: 'notes' } }] }, { reasoning: 'Now the next one. '.repeat(80), chunk: 6, delayMs: 50, toolCalls: [list(5)] }, { content: 'All of it is done, and here is what I found. '.repeat(20), chunk: 6, delayMs: 40 });
  if (phone) { await page.fill('#m-input', 'check the volume and open the notes app'); await page.dispatchEvent('#m-send', 'click'); } else { await page.fill('#hud-chat-input', 'check the volume and open the notes app'); await page.keyboard.press('Enter'); }
  const only = async () => { const l = await loops(page), names = new Set(l.map(([n]) => n)); names.delete('work-roll'); assert.deepEqual([...names], [], 'nothing else repeats'); return l.map(([, on]) => String(on)); };
  // first the thought alone, then the job with its list, then the answer
  await page.waitForFunction((c) => [...document.querySelectorAll('.t-label, .m-thought-label')].some((n) => n.textContent === 'Thinking') || c, false, { timeout: 15_000 }); await page.waitForTimeout(100);
  if (calm) assert.deepEqual(await loops(page), []); else { const on = await only(); assert.ok(on.some((x) => /t-label|m-thought-label/.test(x)), on.join()); assert.ok(on.some((x) => /orb/.test(x)), on.join()); }
  await page.waitForSelector('.live > .task-card [data-status="doing"]', { state: 'attached', timeout: 15_000 }); await page.waitForTimeout(700);
  if (calm) assert.deepEqual(await loops(page), []); else {
    const on = await only(); for (const x of ['task-text', 'steps-label', 'orb']) assert.ok(on.some((c) => c.includes(x)), `${x} in ${on.join()}`);
    if (shots) await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    // under the band and beside it the words stay readable: the dimmest they get is 65 % of the full text colour
    const c = await page.evaluate(() => { const n = document.querySelector('.task-text:is([data-status="doing"] > *)'), rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number), lum = (v) => { const [r, g, b] = v.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; const p = document.createElement('i'); p.style.color = 'var(--bg)'; document.body.append(p); const bg = rgb(getComputedStyle(p).color), ink = rgb(getComputedStyle(n).color).map((x, i) => x * 0.65 + bg[i] * 0.35), [a, b] = [lum(ink), lum(bg)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); }); assert.ok(c >= 4.5, `contrast ${c.toFixed(2)}`);
  }
  await page.waitForFunction(() => /All of it is done/.test(document.body.textContent), null, { timeout: 30_000 }); if (!calm) assert.ok((await only()).some((x) => /orb/.test(x)), 'the logo while the answer is written');
  await page.waitForFunction(() => !document.querySelector('.is-working, .chat-item[data-state="running"]'), null, { timeout: 30_000 }); await page.waitForTimeout(300); assert.deepEqual((await loops(page)), [], 'at rest nothing moves');
  if (!phone && !calm) assert.deepEqual(await page.evaluate(() => { const b = document.querySelector('.chat-item'), name = () => getComputedStyle(b.querySelector('.ci-name')).animationName, was = name(); b.dataset.state = 'running'; const now = name(); b.dataset.state = 'waiting'; const waits = name(); delete b.dataset.state; return [was, now, waits]; }), ['none', 'work-roll', 'none'], 'a chat in the list: only while it is worked in');
  assert.deepEqual(errors, []); await ctx.close();
});
