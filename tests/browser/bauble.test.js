// The glass ball of the new-chat page (src/christmas/bauble.js): the nodes stay inside it, it hangs on its wire, it is in nobody's way.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { REACH } from '../../src/christmas/bauble.js';

const VITE_PORT = 5191;
let vite, browser;
before(async () => {
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); });

async function open({ file = 'classic.html', choice = 'on', zoom = 1, ...ctx } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...ctx });
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript(([c, f, z]) => { localStorage.setItem('jarvis.christmas', c); localStorage.setItem('jarvis.zoom', z); localStorage.setItem('jarvis.ui', f === 'classic.html' ? 'classic' : 'nodes'); }, [choice, file, String(zoom)]);
  await page.goto(`http://localhost:${VITE_PORT}/${file}`);
  if (choice === 'on') await waitFor(() => page.evaluate(() => (document.querySelector('.xm-glass')?.width ?? 0) > 1 && document.querySelector('.xm-glass').getBoundingClientRect().width > 9));
  else await page.waitForSelector('#christmas-row', { state: 'attached' });
  await page.waitForTimeout(600);
  return page;
}
// For some time, the farthest painted pixel of the sphere from its middle, as a share of its box; faint: what the mask lets through counts.
const reach = (p, ms) => p.evaluate(async (time) => {
  const c = document.querySelector('#chat-empty canvas.hero'), g = c.getContext('2d'), n = c.width, stops = getComputedStyle(c).maskImage.match(/[\d.]+(?=%)/g).map((v) => v / 200);
  let far = 0, pictures = 0;
  for (const end = performance.now() + time; performance.now() < end; pictures++) {
    await new Promise((k) => requestAnimationFrame(k));
    const d = g.getImageData(0, 0, n, n).data;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / n, seen = Math.max(0, Math.min(1, (stops[1] - r) / (stops[1] - stops[0])));
      if (r > far && d[(y * n + x) * 4 + 3] * seen > 12) far = r;
    }
  }
  return { far, pictures };
}, ms);
const box = (p, s) => p.evaluate((q) => { const b = document.querySelector(q).getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, x: b.left + b.width / 2, y: b.top + b.height / 2, width: b.width }; }, s);

for (const [file, height, zoom] of [['classic.html', 800, 1], ['index.html', 800, 1], ['classic.html', 480, 1], ['classic.html', 1000, 1.3]]) {
  test(`${file}, ${height} high, zoom ${zoom}: the nodes stay inside the glass, turning and after a click, and nothing has moved`, async () => {
    const p = await open({ file, zoom, viewport: { width: 1440, height } });
    const orb = await box(p, '#chat-empty canvas.hero'), glass = await box(p, '.xm-glass');
    for (const k of ['left', 'top', 'width']) assert.ok(Math.abs(orb[k] - glass[k]) < 0.6, `${k}: sphere ${orb[k]}, glass ${glass[k]}`);
    const turning = await reach(p, 3000);
    assert.ok(turning.pictures > 5 && turning.far > 0.2, 'the sphere is drawn');
    assert.ok(turning.far < REACH * 0.85, `a clear gap while it turns: ${turning.far}`);
    await p.mouse.click(orb.x + orb.width * 0.1, orb.y);
    assert.ok((await reach(p, 1500)).far < REACH, 'after a click');
    for (let i = 0; i < 5; i++) await p.mouse.click(orb.x, orb.y);
    assert.ok((await reach(p, 1500)).far < REACH, 'after five quick ones');
    assert.ok(glass.bottom <= (await box(p, '#greet')).top, 'clear of the greeting');
    const off = await open({ file, zoom, choice: 'off', viewport: { width: 1440, height } });
    for (const s of ['#chat-empty canvas.hero', '#greet', '#composer-card']) assert.equal((await box(p, s)).top, (await box(off, s)).top, `${s} stays where it is without Christmas`);
    assert.deepEqual([...p.errors, ...off.errors], []);
    await off.close(); await p.close();
  });
}

test('the wire runs from the top to the ring, the cap sits on the glass, the pointer goes through to the sphere', async () => {
  const p = await open();
  const [wire, ring, cap, glass, host] = await Promise.all(['.xm-thread', '.xm-ring', '.xm-metal > path:last-child', '.xm-glass', '#chat-host'].map((s) => box(p, s)));
  const top = glass.top + glass.width * (0.5 - REACH); // where the glass itself begins
  assert.ok(wire.top < host.top && Math.abs(wire.bottom - ring.top) < 2 && Math.abs(wire.x - glass.x) < 1, 'wire');
  assert.ok(ring.bottom >= cap.top && cap.top < top && cap.bottom > top, 'ring, cap and glass touch');
  for (const [dx, dy] of [[0, 0], [-0.3, -0.3], [0, -0.46]]) assert.equal(await p.evaluate(([x, y]) => document.elementFromPoint(x, y).matches('canvas.hero'), [glass.x + dx * glass.width, glass.y + dy * glass.width]), true);
  assert.equal(await p.getAttribute('.xm-hook', 'aria-hidden'), 'true');
  const swings = () => p.evaluate(() => ['canvas.hero', '.xm-hook'].map((s) => document.querySelector(`#chat-empty ${s}`).getAnimations().length).join());
  assert.equal(await swings(), '0,0', 'it hangs still');
  await p.mouse.click(glass.x + 40, glass.y);
  assert.equal(await swings(), '1,1', 'a press: glass and nodes swing together');
  await waitFor(async () => (await swings()) === '0,0', 4000);
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.mouse.click(glass.x + 40, glass.y);
  assert.equal(await swings(), '0,0', 'not with reduced motion');
  await p.close();
});

test('it is painted for the theme, and off, the Code page and a conversation have none of it', async () => {
  const p = await open({ colorScheme: 'dark' });
  const picture = () => p.evaluate(() => document.querySelector('.xm-glass').toDataURL());
  const dark = await picture();
  await p.emulateMedia({ colorScheme: 'light' });
  await waitFor(async () => (await picture()) !== dark);
  await p.click('.mode-btn[data-page="code"]');
  assert.equal(await p.isVisible('.xm-hook'), false, 'Code');
  await p.click('.mode-btn[data-page="chat"]');
  assert.equal(await p.isVisible('.xm-hook'), true);
  await p.evaluate(() => { const e = document.createElement('div'); e.className = 'chat-line user'; e.textContent = 'hello'; document.getElementById('chat-output').append(e); });
  assert.equal(await p.isVisible('.xm-hook'), false, 'a conversation');
  await p.evaluate(() => { document.getElementById('chat-output').replaceChildren(); document.querySelector('[data-christmas="off"]').click(); });
  assert.deepEqual(await p.evaluate(() => { const c = document.querySelector('#chat-empty canvas.hero'); return [document.querySelectorAll('.xm-hook, .xm-glass').length, getComputedStyle(c).maskImage, c.getAttribute('style')]; }), [0, 'none', null]);
  assert.deepEqual(p.errors, []);
  await p.close();
});
