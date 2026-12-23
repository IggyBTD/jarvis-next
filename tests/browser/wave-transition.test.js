// The wave page switch (src/core/wave-transition.js) on the real page, and both ways on a production build. SHOTS_DIR=... writes mid-sweep pictures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build, createServer, preview } from 'vite';
import { chromium } from 'playwright';
import { ROOT } from '../../server/core/config.js';
import { tmpDir, rmDir } from '../helpers.js';

const VITE_PORT = 5184, SHOTS = process.env.SHOTS_DIR;
let vite, browser, page;
const errors = [];
before(async () => {
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, colorScheme: 'dark' }); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('jarvis.christmas', 'off')); // pictures are compared: nothing may fall in them
  await page.goto(`http://localhost:${VITE_PORT}/index.html`);
  await page.waitForTimeout(800);
  // a long chat, and a switch with an obvious new view
  await page.evaluate(async () => {
    window.wave = await import('/src/core/wave-transition.js');
    const out = document.getElementById('chat-output');
    for (let i = 0; i < 200; i += 1) {
      const line = document.createElement('div');
      line.className = `chat-line ${i % 2 ? 'assistant' : 'user'}`;
      line.id = `msg-${i}`;
      line.innerHTML = `<p>Message ${i}. <strong>Some</strong> text with <code>code</code> in it, long enough to wrap a little on the page.</p><pre><code>const a = ${i};</code></pre>`;
      out.append(line);
    }
    out.scrollTop = out.scrollHeight / 2;
    document.getElementById('hud-chat-input').value = 'half typed';
    // a frame, as an open artifact is: its own page, with something to see in it
    const frame = Object.assign(document.createElement('iframe'), { id: 'art', srcdoc: '<body style="margin:0;background:rgb(0,200,0)">' });
    frame.style.cssText = 'position:fixed;right:20px;bottom:120px;width:300px;height:300px;border:0;z-index:40';
    document.getElementById('app').append(frame);
    const s = document.createElement('style');
    s.textContent = 'body.next #app { visibility: hidden } body.next { background: rgb(255, 0, 255) }';
    document.head.append(s);
    window.flip = () => document.body.classList.toggle('next');
  });
});
after(async () => { await browser?.close(); await vite?.close(); });

const overlays = () => page.locator('.jw-overlay').count();
const reset = () => page.evaluate(() => document.body.classList.remove('next'));
const held = `window.sweeps = () => document.getAnimations().filter((a) => a.effect.pseudoElement?.startsWith('::view-transition') && a.effect.getComputedTiming().duration === 1900);
  window.holdAt = async (at) => {
    while (sweeps().length < 3) await new Promise((r) => requestAnimationFrame(r));
    for (const a of sweeps()) { a.pause(); a.currentTime = 1900 * at; }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  };
  { const real = window.setTimeout; window.setTimeout = (fn, ms, ...a) => (window.hold && ms === 2300 ? 0 : real(fn, ms, ...a)); } // the fallback must not end a held sweep`;
// starts a sweep and holds it at a fraction of its time
const hold = (at) => page.evaluate(async ([at, held]) => {
  if (!window.holdAt) (0, eval)(held);
  window.hold = true;
  window.done = window.wave.waveTo(window.flip);
  await window.holdAt(at);
  window.hold = false;
}, [at, held]);
const end = () => page.evaluate(() => { for (const a of window.sweeps()) a.finish(); return window.done; });
// how much of two pictures differs, from a row down
const differs = (a, b, from = 0, p = page) => p.evaluate(async ([a, b, from]) => {
  const data = async (s) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))])); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height); };
  const [x, y] = [await data(a), await data(b)];
  let n = 0;
  for (let i = from * x.width * 4; i < x.data.length; i += 4) if (Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]) > 30) n += 1;
  return n / (x.data.length / 4 - from * x.width);
}, [a.toString('base64'), b.toString('base64'), from]);
// colour of one pixel of a screenshot
async function pixel(x, y) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(1, 1).getContext('2d'); c.drawImage(bmp, 0, 0);
    return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).join(',');
  }, png.toString('base64'));
}

for (const zoom of [1, 1.3, 0.8]) test(`the old view is the page as it was, a frame in it and the focus ring included, with the app zoomed to ${zoom}`, async () => {
  await page.evaluate((z) => { document.documentElement.style.zoom = z === 1 ? '' : z; const out = document.getElementById('chat-output'); out.scrollTop = out.scrollHeight / 2; document.getElementById('hud-chat-input').focus(); }, zoom);
  await page.waitForTimeout(3200); // the logo has come to rest
  const before = await page.screenshot();
  await hold(0);
  const start = await page.screenshot();
  await page.evaluate(() => window.holdAt(0.5));
  const half = await page.screenshot();
  const at = await page.evaluate(() => { // where the wave is: its line runs through the gap between the two views
    const [cover, , line] = window.sweeps().map((a) => new DOMMatrix(getComputedStyle(document.documentElement, a.effect.pseudoElement).transform).f);
    return { cover, line };
  });
  await end(); await reset();
  await page.evaluate(() => { document.documentElement.style.zoom = ''; });
  if (SHOTS) for (const [n, png] of Object.entries({ before, start, half })) fs.writeFileSync(path.join(SHOTS, `${n}-${zoom}.png`), png);
  assert.ok(Math.abs((at.cover - at.line) * zoom - 48) < 2, JSON.stringify(at));
  // the snapshot is put on the same pixels; text of a zoomed page may be smoothed a little differently
  for (const [name, png, from] of [['start', start, 0], ['half', half, 680]]) { const d = await differs(before, png, from); assert.ok(d < 0.004, `${name}: ${(d * 100).toFixed(2)} % of pixels differ`); }
});

test('half way: the new view above the wave, the old below; no id twice; clicks reach the new page; nothing is left behind', async () => {
  await hold(0.5);
  assert.equal(await pixel(960, 60), '255,0,255', 'new view above');
  assert.notEqual(await pixel(960, 1000), '255,0,255', 'old view below');
  assert.equal(await pixel(1750, 850), '0,200,0', 'what is in a frame of the old view');
  const state = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    return { twice: ids.length - new Set(ids).size, hit: document.elementFromPoint(960, 1000)?.closest('.jw-overlay') ?? null, sweeping: document.body.dataset.sweeping };
  });
  assert.deepEqual(state, { twice: 0, hit: null, sweeping: 'in' });
  await end(); await reset();
  assert.equal(await overlays(), 0);
  assert.deepEqual(await page.evaluate(() => [/jw-|transition/.test(document.documentElement.style.cssText), 'sweeping' in document.body.dataset, document.getAnimations().filter((a) => a.effect.pseudoElement?.startsWith('::view')).length]), [false, false, 0]);
});

test('pictures at 25, 50 and 75 %, dark and light', { skip: !SHOTS }, async () => {
  for (const scheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const at of [0.25, 0.5, 0.75]) {
      await reset();
      await page.evaluate(() => { window.flip = () => { document.querySelector('.nav-item[data-page="settings"]').click(); }; });
      await hold(at);
      await page.screenshot({ path: path.join(SHOTS, `${scheme}-${at * 100}.png`) });
      await end();
      await page.click('.mode-btn[data-page="chat"]');
    }
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => { window.flip = () => document.body.classList.toggle('next'); });
});

test('a second call finishes the first; every apply runs once, in order; onDone fires', async () => {
  const r = await page.evaluate(async () => {
    const order = [];
    let done = 0;
    const first = window.wave.waveTo(() => { order.push('a'); }, { onDone: () => { done += 1; } });
    const second = window.wave.waveTo(() => { order.push('b'); });
    await first;
    const during = document.querySelectorAll('.jw-overlay').length;
    const t = performance.now();
    await second;
    return { order, done, during, took: performance.now() - t };
  });
  assert.deepEqual([r.order.join(''), r.done, r.during], ['ab', 1, 1]);
  assert.ok(r.took > 1700 && r.took < 2600, `took ${r.took}`);
  assert.equal(await overlays(), 0);
});

test('a key before the picture is taken meets the new page: the switch is made at once, without the wave', async () => {
  const r = await page.evaluate(async () => {
    let applied = 0, seen;
    const read = () => { seen = applied; };
    addEventListener('keydown', read);
    const p = window.wave.waveTo(() => { applied += 1; });
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'F24', bubbles: true }));
    removeEventListener('keydown', read);
    await p;
    await new Promise((ok) => setTimeout(ok, 100));
    return { seen, applied };
  });
  assert.deepEqual(r, { seen: 1, applied: 1 });
  assert.equal(await overlays(), 0);
});

test('apply throwing: no overlay left, the error comes back', async () => {
  const message = await page.evaluate(() => window.wave.waveTo(() => { throw new Error('boom'); }).then(() => 'resolved', (e) => e.message));
  assert.equal(message, 'boom');
  assert.equal(await overlays(), 0);
});

test('no frames (hidden tab): the fallback still removes the overlay', async () => {
  await page.evaluate(() => { window.done = window.wave.waveTo(() => {}); const pause = () => { for (const a of window.sweeps()) a.pause(); }; const id = setInterval(pause, 50); return window.done.then(() => clearInterval(id)); });
  assert.equal(await overlays(), 0);
});

test('reduced motion: a short fade, no wave', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const r = await page.evaluate(async () => {
    const t = performance.now();
    const p = window.wave.waveTo(() => {});
    const line = !!document.querySelector('.jw-line');
    await p;
    return { line, took: performance.now() - t };
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(r.line, false);
  assert.ok(r.took < 600, `took ${r.took}`);
  assert.equal(await overlays(), 0);
});

test('200 messages: the switch comes quickly, and the sweep keeps its frames', async () => {
  const r = await page.evaluate(async () => {
    const frames = [];
    let last = 0, on = true, applied;
    const t = performance.now();
    (function tick(now) { if (last) frames.push(now - last); last = now ?? 0; if (on) requestAnimationFrame(tick); })();
    await window.wave.waveTo(() => { applied = performance.now() - t; });
    on = false;
    frames.sort((a, b) => a - b);
    return { applied, n: frames.length, median: frames[frames.length >> 1], p95: frames[Math.floor(frames.length * 0.95)], max: frames.at(-1) };
  });
  console.log('apply after ms', r.applied.toFixed(1), '| frames', r.n, 'median', r.median.toFixed(1), 'p95', r.p95.toFixed(1), 'max', r.max.toFixed(1));
  assert.ok(r.applied < 250, `applied after ${r.applied}`);
  assert.deepEqual(errors, []);
});

test('zoomed to 1.3, the chat menu and a tooltip open where they belong', async () => {
  await page.evaluate(() => { document.documentElement.style.zoom = 1.3; });
  const at = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, top: r.top, mid: r.left + r.width / 2, bottom: r.bottom }; }, sel);
  await page.click('#chat-title-btn');
  const [title, menu] = [await at('#chat-title-btn'), await at('#app-menu')];
  assert.ok(Math.abs(menu.left - title.left) < 24 && menu.top - title.bottom < 16 && menu.top >= title.bottom - 8, JSON.stringify({ title, menu }));
  await page.keyboard.press('Escape');
  await page.hover('#head-search'); await page.waitForTimeout(900);
  const [button, tip] = [await at('#head-search'), await at('#app-tip')];
  assert.ok(Math.abs(tip.mid - button.mid) < 4 && tip.top - button.bottom < 14 && tip.top >= button.bottom, JSON.stringify({ button, tip }));
  await page.evaluate(() => { document.documentElement.style.zoom = ''; });
});

test('production build, with snow: into Jarvis Mode the chat stands still, out of it the speech page does while its sphere moves on', async () => {
  const outDir = tmpDir('wave-dist');
  let served, p;
  try {
    await build({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'error', build: { outDir, emptyOutDir: true } });
    served = await preview({ root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'error', build: { outDir }, preview: { port: 0 } });
    p = await browser.newPage({ viewport: { width: 1600, height: 900 }, colorScheme: 'dark' }); p.setDefaultTimeout(8000);
    p.on('pageerror', (e) => errors.push(e.message));
    await p.addInitScript(`localStorage.setItem('jarvis.christmas', 'on'); localStorage.setItem('jarvis.zoom', '1.1');`);
    await p.goto(`http://localhost:${served.httpServer.address().port}/index.html`);
    await p.waitForFunction(() => document.querySelector('.xm-hat, .xm'));
    await p.evaluate(held);
    await p.addStyleTag({ content: '.xm-snow { visibility: hidden }' }); // it is there and falls, but pictures are compared
    await p.evaluate(() => { // a line in the chat, so the snow and the logo of the empty page are not there
      const line = Object.assign(document.createElement('div'), { className: 'chat-line assistant', innerHTML: '<div class="chat-text"><p>Some words</p><pre><code>const a = 1;</code></pre></div>' });
      document.getElementById('chat-output').append(line);
      document.getElementById('hud-chat-input').focus();
    });
    await p.waitForTimeout(3200);
    const go = (key, at) => Promise.all([p.evaluate((at) => { window.hold = true; return window.holdAt(at); }, at), p.keyboard.press(key)]);
    const shot = async (n) => { const png = await p.screenshot(); if (SHOTS) fs.writeFileSync(path.join(SHOTS, `build-${n}.png`), png); return png; };
    const still = async (a, b, from, most) => { const d = await differs(a, b, from, page); assert.ok(d < most, `${(d * 100).toFixed(2)} % of pixels differ`); };

    const chat = await shot('in-before');
    await go('Control+Shift+J', 0.35);
    await still(chat, await shot('in-35'), 330, 0.004);
    await p.evaluate(() => { for (const a of window.sweeps()) a.finish(); });
    await p.waitForFunction(() => !document.querySelector('.jw-overlay'));
    await p.waitForTimeout(600);

    const speech = await shot('out-before');
    await go('Escape', 0.35);
    const now = await p.evaluate(() => ({ page: document.body.dataset.page, focus: document.activeElement.id, snow: !!document.querySelector('#page-jarvis .xm-snow'), inert: document.getElementById('page-jarvis').inert, hit: !!document.elementFromPoint(800, 600)?.closest('#page-jarvis') }));
    assert.deepEqual(now, { page: 'chat', focus: 'hud-chat-input', snow: true, inert: true, hit: false });
    const one = await shot('out-35');
    await still(speech, one, 710, 0.004); // under the sphere: caption, buttons, corners
    await p.waitForTimeout(500);
    assert.ok(await differs(one, await shot('out-35-later'), 330, page) > 0.0005, 'the sphere moves on in the view that is leaving');
    await p.evaluate(() => { for (const a of window.sweeps()) a.finish(); });
    await p.waitForFunction(() => !document.querySelector('.jw-overlay'));
    assert.deepEqual(await p.evaluate(() => { const j = document.getElementById('page-jarvis'); return [getComputedStyle(j).display, j.inert, j.querySelectorAll('.xm-snow').length, j.style.cssText]; }), ['none', false, 0, '']);
    assert.deepEqual(errors, []);
  } finally { await p?.close(); await served?.close(); rmDir(outDir); }
});
