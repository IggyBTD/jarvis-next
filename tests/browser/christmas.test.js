// Christmas (src/christmas): on by the date or by hand, never in the way, and all of it gone when it is off.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5181;
let vite, browser;
before(async () => {
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); });

async function open({ choice, date = '2026-12-10T10:20:00', file = 'index.html', ...ctx } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...ctx });
  page.setDefaultTimeout(8000);
  page.asked = []; page.errors = [];
  page.on('request', (r) => page.asked.push(r.url()));
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.clock.install({ time: new Date(date) });
  await page.addInitScript(([c, classic]) => { if (c) localStorage.setItem('jarvis.christmas', c); if (classic) localStorage.setItem('jarvis.ui', 'classic'); }, [choice, file === 'classic.html']);
  await page.goto(`http://localhost:${VITE_PORT}/${file}`);
  await page.waitForSelector('#christmas-row', { state: 'attached' });
  await page.waitForTimeout(400);
  return page;
}
const parts = (p) => p.locator('.xm').count();
const on = (p) => waitFor(async () => (await parts(p)) > 0);
const fetched = (p) => p.asked.some((u) => /christmas\/christmas\./.test(u));
const jarvis = async (p) => { await p.evaluate(() => document.querySelector('.mode-btn[data-page="jarvis"]').click()); await p.waitForFunction(() => document.body.dataset.page === 'jarvis' && !document.querySelector('.jw-overlay')); }; // the page-switch wave shows a copy of the old page
// what the snow is doing: ['running'] when two pictures of it differ, ['paused'] when they do not, [] when there is none
const flakes = (p) => p.evaluate(async () => { const c = document.querySelector('.xm-snow'); if (!c) return []; const a = c.toDataURL(); await new Promise((k) => setTimeout(k, 250)); return [c.toDataURL() === a ? 'paused' : 'running']; });

test('automatic: 1 December to 6 January, and by itself after midnight', async () => {
  for (const [date, want] of [['2026-11-30T12:00:00', false], ['2026-12-01T00:00:10', true], ['2027-01-06T23:00:00', true], ['2027-01-07T00:00:10', false]]) {
    const p = await open({ date });
    if (want) await on(p); else assert.deepEqual([await parts(p), fetched(p)], [0, false], `${date}: nothing in the page, nothing fetched`);
    await p.close();
  }
  const p = await open({ date: '2026-11-30T23:59:50' });
  assert.equal(await parts(p), 0);
  await p.clock.fastForward(15000);
  await on(p);
  await p.close();
});

for (const file of ['index.html', 'classic.html']) {
  test(`${file}: the switch works at once and off leaves nothing behind`, async () => {
    const p = await open({ date: '2026-07-01T10:00:00', file });
    const pristine = () => p.evaluate(() => ({ xm: document.querySelectorAll('.xm, [class*="xm-"], [id^="xm-"]').length, sheets: document.adoptedStyleSheets.length, ring: getComputedStyle(document.querySelector('.jm-ring line')).visibility, falling: document.getAnimations().filter((a) => a.effect?.target?.closest?.('.xm-snow')).length }));
    const clean = await pristine();
    assert.equal(fetched(p), false);
    await p.click('#side-foot [data-page="settings"]');
    await p.click('#set-nav [data-to="appearance"]');
    await p.click('[data-christmas="on"]');
    await on(p);
    assert.equal(await p.getAttribute('[data-christmas="on"]', 'aria-pressed'), 'true');
    await jarvis(p);
    assert.equal(await p.textContent('#xm-days'), '177 days to Christmas');
    await p.evaluate(() => document.querySelector('[data-christmas="off"]').click());
    assert.deepEqual(await pristine(), clean);
    assert.equal(await p.evaluate(() => localStorage.getItem('jarvis.christmas')), 'off');
    await p.evaluate(() => { const b = (c) => document.querySelector(`[data-christmas="${c}"]`).click(); b('on'); b('off'); b('on'); }); // faster than the file loads
    await on(p);
    assert.equal(await p.locator('.xm-hat').count(), 1, 'never twice');
    assert.deepEqual(p.errors, []);
    await p.close();
  });
}

test('the countdown', async () => {
  for (const [date, want] of [['2026-12-23T12:00:00', '2 days to Christmas'], ['2026-12-24T23:00:00', 'Christmas is tomorrow'], ['2026-12-25T08:00:00', 'Merry Christmas, sir.'], ['2026-12-28T08:00:00', ''], ['2027-01-07T08:00:00', '352 days to Christmas']]) {
    const p = await open({ date, choice: 'on' });
    await on(p); await jarvis(p);
    assert.equal(await p.textContent('#xm-days'), want, date);
    await p.close();
  }
  const p = await open({ date: '2026-12-24T23:59:50' });
  await on(p); await jarvis(p);
  await p.clock.fastForward(12000);
  await waitFor(async () => (await p.textContent('#xm-days')) === 'Merry Christmas, sir.');
  await p.close();
});

test('nothing catches a click, a key or a screen reader', async () => {
  const p = await open();
  await on(p);
  const hit = () => p.evaluate(() => [...document.querySelectorAll('.xm, .xm *')].filter((e) => getComputedStyle(e).pointerEvents !== 'none' || (e.id !== 'xm-days' && !e.closest('[aria-hidden="true"]'))).map((e) => e.outerHTML.slice(0, 80)));
  assert.deepEqual(await hit(), []);
  await p.click('#new-chat');
  await jarvis(p);
  assert.deepEqual(await hit(), []);
  assert.equal(await p.evaluate(() => { const r = document.getElementById('jm-talk').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + 3).closest('button')?.id; }), 'jm-talk', 'the snow on the button is the button');
  await p.close();
});

// the message box: how many rows of the canvas above it hold lying snow, in the middle of the box
const lying = (p) => p.evaluate(() => {
  const c = document.querySelector('#chat-host > .xm-snow'), h = c.getBoundingClientRect(), b = document.getElementById('composer-card').getBoundingClientRect(), k = c.width / h.width, g = c.getContext('2d');
  let all = 0;
  for (let x = 0.4; x < 0.6; x += 0.01) for (let y = 1; y < 24; y++) if (g.getImageData((b.left - h.left + b.width * x) * k, (b.top - h.top - y) * k, 1, 1).data[3] > 250) all++;
  return all;
});
const say = (p, role, text) => p.evaluate(([r, t]) => { const e = document.createElement('div'); e.className = `chat-line ${r}`; e.textContent = t; document.getElementById('chat-output').append(e); }, [role, text]);

test('the chat page: it snows on a new chat and on in the conversation, and the scene goes when the talking starts', async () => {
  const p = await open();
  await waitFor(async () => (await flakes(p))[0] === 'running');
  assert.equal(await p.isVisible('.xm-ground'), true);
  assert.equal(await p.isVisible('.xm-hook'), true);
  const beat = () => p.getAttribute('.xm-scene', 'data-beat');
  await p.fill('#hud-chat-input', 'a'); const one = await beat(); await p.fill('#hud-chat-input', 'ab');
  assert.notEqual(await beat(), one, 'the lights take turns with every key');
  await say(p, 'user', 'hello'); await say(p, 'assistant', 'Good evening, sir.');
  assert.equal(await p.isVisible('.xm-ground'), false);
  await p.evaluate(() => document.getElementById('chat-output').replaceChildren());
  assert.ok((await ground(p)).mean > 2, 'a new chat: the ground is there again');
  await say(p, 'user', 'hello');
  assert.equal(await p.isVisible('.xm-hook'), false);
  await waitFor(async () => (await flakes(p))[0] === 'running');
  assert.equal(await p.locator('.xm-snow').count(), 1);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('snow answers: it lies on the message box, the pointer sweeps it off, a click on nothing throws some up', async () => {
  const p = await open();
  await p.waitForTimeout(1200);
  const before = await lying(p);
  assert.ok(before > 30, `lying snow ${before}`);
  const b = await p.locator('#composer-card').boundingBox();
  for (let round = 0; round < 3; round++) for (let i = 0; i <= 30; i++) await p.mouse.move(b.x + b.width * (0.3 + 0.4 * (i / 30)), b.y - 4);
  await p.waitForTimeout(200);
  const after = await lying(p);
  assert.ok(after < before / 2, `${before} swept to ${after}`);
  await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); // a control is still only a control
  assert.equal(await p.evaluate(() => document.activeElement.id), 'hud-chat-input');
  assert.deepEqual(p.errors, []);
  await p.close();
});

// the ground: how deep the snow is, in px, in the middle and near both sides (it is the only thing there that hides what is behind it),
// and how much room is left between the message box with its pills and the highest thing drawn, the snow or the canvas it is in
const ground = async (p) => (await p.waitForFunction(() => document.querySelector('.xm-ground')?.getBoundingClientRect().height > 0), p.evaluate(() => {
  const c = document.querySelector('.xm-ground'), r = c.getBoundingClientRect(), k = c.width / r.width, g = c.getContext('2d');
  const deep = [0.06, 0.3, 0.5, 0.7, 0.94].map((u) => { const d = g.getImageData(Math.round(c.width * u), 0, 1, c.height).data; let y = c.height; while (y > 0 && d[(y - 1) * 4 + 3] > 250) y--; return (c.height - y) / k; });
  const box = Math.max(...[document.getElementById('composer-dock'), ...document.querySelectorAll('#chat-stack > .machine')].map((e) => e.getBoundingClientRect().bottom));
  return { deep, mean: deep.reduce((a, b) => a + b) / deep.length, open: r.bottom - Math.max(...deep) - box, room: r.bottom - box, over: r.top - box };
}));
const minutes = async (p, n) => { await p.clock.fastForward(n * 60000); await p.waitForTimeout(1500); };

test('the snow on the ground rises with time, has its ceiling and is remembered for the day', async () => {
  const p = await open();
  await on(p);
  const seen = [await ground(p)];
  for (const n of [5, 15, 40]) { await minutes(p, n); seen.push(await ground(p)); }
  const [start, five, twenty, hour] = seen.map((s) => s.mean);
  assert.ok(start > 2 && five > start + 5 && twenty > five + 8 && hour > twenty + 8, `0, 5, 20, 60 minutes: ${[start, five, twenty, hour]}`);
  assert.ok(Math.max(...seen[3].deep) - Math.min(...seen[3].deep) > 5, 'uneven, as snow is');
  await p.reload();
  await on(p); await p.waitForTimeout(400);
  assert.ok(Math.abs((await ground(p)).mean - hour) < 3, 'the same after a reload');
  await minutes(p, 12 * 60);
  for (const [width, height] of [[1280, 800], [1440, 900], [2560, 1440], [960, 640]]) {
    await p.setViewportSize({ width, height });
    if (width < 1100) await p.evaluate(() => document.getElementById('ws-toggle').click()); // too narrow for both: the panel makes room for the conversation
    await p.waitForTimeout(900);
    const g = await ground(p);
    assert.ok(g.open >= g.room * 0.3 && g.over >= 0, `${width}x${height}: snow and mountains stay under the message box ${JSON.stringify(g)}`);
  }
  await p.clock.fastForward(24 * 3600000);
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.reload();
  await on(p); await p.waitForTimeout(400);
  assert.ok((await ground(p)).mean < five, 'a new day begins with a dusting');
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('the pointer ploughs the snow on the ground, and it fills again', async () => {
  const p = await open();
  await on(p); await minutes(p, 60);
  const flat = (await ground(p)).deep[2], b = await p.locator('.xm-ground').boundingBox();
  for (let i = 0; i <= 40; i++) await p.mouse.move(b.x + b.width * (0.3 + 0.4 * (i / 40)), b.y + b.height - flat + 12);
  await p.waitForTimeout(300);
  assert.ok((await ground(p)).deep[2] < flat - 5, 'a furrow');
  await p.mouse.move(b.x + b.width / 2, 200);
  await p.clock.runFor(35000);
  await waitFor(async () => Math.abs((await ground(p)).deep[2] - flat) < 3);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('snow: all the time in Jarvis Mode, also while a reply is written, still when nobody looks', async () => {
  const p = await open();
  await jarvis(p);
  await waitFor(async () => { const all = await flakes(p); return all.length > 0 && all.every((s) => s === 'running'); });
  assert.equal(await p.locator('.xm-snow').count(), 1);
  await p.evaluate(() => { document.getElementById('dock-stop').hidden = false; });
  await p.evaluate(() => { document.getElementById('dock-stop').hidden = true; });
  await waitFor(async () => (await flakes(p)).every((s) => s === 'running'));
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(async () => (await flakes(p)).every((s) => s === 'paused'));
  await p.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.body.dataset.page === 'chat');
  await waitFor(async () => (await p.locator('#page-jarvis .xm-snow').count()) === 0);
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('reduced motion: lying snow only; forced colours: none of it, the plain ring is back', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await on(p);
  const lies = (await ground(p)).mean;
  assert.ok(lies > 20, `a ground that is already snowy: ${lies}`);
  await minutes(p, 30);
  assert.equal((await ground(p)).mean, lies, 'and still');
  await jarvis(p);
  assert.equal(await p.locator('.xm-snow').count(), 0);
  assert.equal(await p.isVisible('.xm-cap'), true);
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  await waitFor(async () => (await flakes(p)).length > 0);
  await p.emulateMedia({ forcedColors: 'active' });
  await waitFor(async () => (await p.locator('.xm-snow').count()) === 0);
  assert.equal(await p.isVisible('.xm-cap'), false);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.xm-scene')).display), 'none');
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.jm-ring line')).visibility), 'visible');
  await p.close();
});

test('the wreath still tells the minute, and every light is on while he speaks', async () => {
  const p = await open();
  await on(p); await jarvis(p);
  const lit = (s) => p.locator(`.xm-wreath ${s}[data-gone]`).count();
  await waitFor(async () => (await lit('.xm-twig')) === 21); // 10:20
  assert.equal(await lit('.xm-bulb'), 4);
  await p.evaluate(() => { document.getElementById('page-jarvis').dataset.phase = 'speaking'; });
  await waitFor(async () => p.evaluate(() => [...document.querySelectorAll('.xm-wreath .xm-bulb')].every((b) => getComputedStyle(b).opacity === '1')));
  await p.close();
});
