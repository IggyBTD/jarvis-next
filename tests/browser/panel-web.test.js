// The Browser panel in JARVIS's own window, from the page's side: a stand-in for the window hears what the page says over window.ipc. Where the
// tabs are, what lies over them, lending, stopping, and when the picture version is used instead. The real window: window-tabs.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const PORT = 5194;
const PIC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let rig, api, vite, browser;
const done = [], errors = [];
before(async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${PORT}`); } });
  api = await startApi(rig, { browserView: { act: async (b) => { done.push(b.type); return { status: 'ok', window: true }; }, stream: async () => { done.push('stream'); throw Object.assign(new Error('The browser is not running on this computer.'), { status: 409 }); }, shot: async () => null } });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

async function open(file, { tabs = true, zoom = '1' } = {}) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, colorScheme: 'dark' }); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token, real, z, classic]) => {
    localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.zoom', z); if (classic) localStorage.setItem('jarvis.ui', 'classic');
    window.said = []; window.ipc = { postMessage: (m) => { if (m[0] === '{') window.said.push(JSON.parse(m)); } };
    window.hear = (detail) => window.dispatchEvent(new CustomEvent('jarvis:web', { detail })); if (real) window.jarvisTabs = 1;
  }, [api.wsUrl, api.uiToken, tabs, zoom, file.includes('classic')]);
  await page.goto(`http://localhost:${PORT}/${file}`);
  await page.waitForSelector('#target-switch:not([hidden])');
  await page.click('#ws-add'); await page.click('[data-open="browser"]'); await page.waitForSelector('.bw-url');
  if (tabs) await page.waitForFunction(() => window.said.some((m) => m.web === 'hello') || window.jarvisTabs !== 1, null, { timeout: 4000 }).catch(() => {}); // on the Mac there is no hello
  return page;
}
const said = (page, web) => page.evaluate((w) => window.said.filter((m) => m.web === w), web);
const last = async (page, web) => (await said(page, web)).at(-1);
const TAB = { id: 1, side: 'you', lent: false, home: false, title: 'Mine', url: 'https://a.example/x', icon: '', loading: false, fresh: false };
const state = (page, tabs = [TAB], more = {}) => page.evaluate((m) => window.hear(m), { type: 'state', tabs, shown: tabs[0]?.id ?? null, back: false, forward: false, ready: true, ...more });
const never = async (page, web, ms = 400) => { const n = (await said(page, web)).length; await page.waitForTimeout(ms); assert.equal((await said(page, web)).length, n, web); };
const still = async (page) => { const n = (await last(page, 'cover')).n; await page.evaluate((m) => window.hear(m), { type: 'still', n, src: PIC }); return n; };

for (const [file, zoom] of [['classic.html', '1.3'], ['index.html', '1']]) {
  test(`${file} at ${zoom}: the view is where the panel is, and goes where it goes`, async () => {
    const page = await open(file, { zoom });
    await waitFor(() => done.includes('window'));
    assert.equal(done.includes('stream'), false, 'no picture is asked for');
    assert.notEqual((await last(page, 'place'))?.on, true, 'nothing is open yet');
    await state(page); await waitFor(async () => (await last(page, 'place'))?.on);
    const fits = async () => { const [p, r] = [await last(page, 'place'), await page.evaluate(() => { const b = document.querySelector('.bw-stage').getBoundingClientRect(); return [b.x, b.y, b.right, b.bottom]; })]; return Math.abs(p.x - r[0]) <= 1 && Math.abs(p.y - r[1]) <= 3 && Math.abs(p.x + p.w - Math.min(r[2], 1600 - 5 * zoom)) <= 2 && Math.abs(p.y + p.h - Math.min(r[3], 900 - 5 * zoom)) <= 2 && p.zoom === Number(zoom); };
    assert.ok(await fits(), JSON.stringify(await last(page, 'place')));
    await page.setViewportSize({ width: 1600, height: 800 }); await page.setViewportSize({ width: 1600, height: 900 });
    await page.click('#side-toggle'); await waitFor(fits, { timeout: 3000 });
    await page.click('#ws-tabs .ws-tab[data-id="overview"]'); await waitFor(async () => (await last(page, 'place')).on === false);
    await page.click('#ws-tabs .ws-tab[data-id="browser"]'); await waitFor(async () => (await last(page, 'place')).on === true);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true })));
    if (await page.evaluate(() => document.body.dataset.page) === 'settings') await waitFor(async () => (await last(page, 'place')).on === false);
    await state(page, [{ ...TAB, url: 'about:blank' }]); await waitFor(async () => (await last(page, 'place')).on === false);
    assert.deepEqual(errors, []); await page.close();
  });
}

test('an approval is never behind the page: the picture takes the view\'s place, and if it is late the box is cut free', async () => {
  const page = await open('index.html'); await state(page); await waitFor(async () => (await last(page, 'place'))?.on);
  await never(page, 'cover'); // the app at rest lies over nothing
  // in time: picture, then the view goes, then it comes back
  await page.evaluate(() => document.getElementById('gate-dialog').showModal());
  await waitFor(async () => (await said(page, 'cover')).length); const n = await still(page);
  await waitFor(async () => (await last(page, 'covered'))?.n === n);
  await page.evaluate(() => document.getElementById('gate-dialog').close()); await waitFor(async () => (await said(page, 'uncover')).length === 1);
  // late: the place of the box itself is free after a blink, and the view goes when the picture is there after all
  await page.evaluate(() => document.getElementById('gate-dialog').showModal());
  await waitFor(async () => { // all of the box, also while it is still opening
    const hole = (await last(page, 'cover')).holes[0], box = await page.evaluate(() => { const r = document.getElementById('gate-dialog').getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom]; });
    return hole && hole[0] <= box[0] && hole[1] <= box[1] && hole[0] + hole[2] >= box[2] && hole[1] + hole[3] >= box[3];
  });
  assert.equal((await said(page, 'covered')).length, 1); await still(page); await waitFor(async () => (await said(page, 'covered')).length === 2);
  await page.evaluate(() => document.getElementById('gate-dialog').close()); await waitFor(async () => (await said(page, 'uncover')).length === 2);
  assert.deepEqual(errors, []); await page.close();
});

test('a real approval over the page: it can be answered, and the keys are not left with the web page', async () => {
  const page = await open('index.html'); await state(page); await waitFor(async () => (await last(page, 'place'))?.on);
  const answer = rig.gate.requestApproval({ action: 'browser_yours', args: {}, tier: 'T2', target: 'pc', source: 'user', summary: 'Press "Buy"' });
  await page.waitForSelector('#gate-dialog[open]'); await waitFor(async () => (await said(page, 'cover')).length); await still(page); await waitFor(async () => (await said(page, 'covered')).length);
  assert.ok((await said(page, 'focus')).length, 'the window gives the keys to the JARVIS page');
  await page.click('#gate-deny'); assert.equal((await answer).approved, false);
  await waitFor(async () => (await said(page, 'uncover')).length); await page.close();
});

test('a menu hides the view, a notice only cuts its place out, and what lies elsewhere does nothing', async () => {
  const page = await open('index.html'); await state(page); await waitFor(async () => (await last(page, 'place'))?.on); const p = await last(page, 'place');
  const float = (id, x, y) => page.evaluate(([i, l, t]) => { const e = document.getElementById(i) ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: i })); e.style.cssText = `position:fixed;left:${l}px;top:${t}px;width:120px;height:60px;background:#222;translate:none;opacity:1;visibility:visible`; }, [id, x, y]);
  const away = (id) => page.evaluate((i) => { document.getElementById(i).style.cssText = 'display:none'; }, id);
  await float('x-menu', 20, 300); await never(page, 'cover'); await away('x-menu');
  await float('toast', p.x + 50, p.y + 50); await waitFor(async () => (await said(page, 'cover')).length); await still(page);
  const hole = await waitFor(async () => (await last(page, 'cover')).holes[0]); assert.deepEqual(hole, [p.x + 38, p.y + 38, 144, 84]);
  await never(page, 'covered'); await away('toast'); await waitFor(async () => (await said(page, 'uncover')).length === 1);
  await float('x-menu', p.x + 50, p.y + 50); await waitFor(async () => (await last(page, 'cover')).holes.length === 0); await still(page); await waitFor(async () => (await said(page, 'covered')).length === 1);
  await away('x-menu'); await waitFor(async () => (await said(page, 'uncover')).length === 2);
  assert.deepEqual(errors, []); await page.close();
});

test('lending a tab, taking it back, stopping JARVIS and letting him go on', async () => {
  const page = await open('index.html'); await state(page);
  const hand = page.locator('.bw-hand'); assert.equal(await hand.textContent(), 'Lend to JARVIS'); await hand.click(); assert.deepEqual(await last(page, 'lend'), { web: 'lend', tab: 1 });
  await state(page, [{ ...TAB, lent: true }]); assert.equal(await page.locator('.bw-tab[data-lent] .bw-who').textContent(), 'Lent');
  assert.equal(await hand.textContent(), 'Take back'); await hand.click(); assert.deepEqual(await last(page, 'take'), { web: 'take', tab: 1 });
  await state(page, [{ ...TAB, home: true, url: 'http://192.168.1.1/' }]); assert.equal(await hand.isVisible(), false, 'an address of their own network is not lent');
  await state(page, [{ ...TAB, side: 'jarvis' }]); assert.equal(await hand.isVisible(), false, 'he does nothing there now');
  await page.evaluate(() => window.hear({ type: 'say', working: true, paused: null, front: 1 }));
  assert.equal(await hand.textContent(), 'Stop JARVIS'); done.length = 0; await hand.click(); await waitFor(() => done.includes('stop'));
  await page.evaluate(() => window.hear({ type: 'say', working: false, paused: 'stop', front: 1 })); assert.match(await page.textContent('.bw-notice'), /You stopped JARVIS/); assert.equal(await hand.isVisible(), false);
  await page.click('.bw-notice button'); await waitFor(() => done.includes('resume'));
  await page.evaluate(() => window.hear({ type: 'say', working: false, paused: null, front: 1 })); assert.equal(await page.isVisible('.bw-notice'), false);
  await page.evaluate(() => window.hear({ type: 'say', working: false, paused: 'person', front: 1 })); assert.match(await page.textContent('.bw-notice'), /You took over/);
  await page.close();
});

for (const file of ['classic.html', 'index.html']) test(`${file}: lending says in the chat where to talk about the tab, and the chip goes with the loan`, async () => {
  const page = await open(file, { zoom: file === 'classic.html' ? '1.3' : '1' }), tube = { ...TAB, title: 'YouTube', url: 'https://www.youtube.com/', icon: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect y="2" width="16" height="12" rx="3" fill="red"/><path d="M6 5l5 3-5 3z" fill="white"/></svg>')}` }, lent = { ...tube, lent: true };
  const chip = page.locator('#lent-chip'), box = page.locator('#hud-chat-input'), hint = () => box.getAttribute('placeholder'), toast = () => page.locator('#toast').textContent();
  await state(page, [tube]); assert.equal(await chip.isVisible(), false); const usual = await hint();
  await page.locator('#hud-chat-input').evaluate((e) => e.blur());
  await state(page, [lent]);
  await chip.waitFor(); assert.match(await chip.innerText(), /^youtube\.com, lent to JARVIS/); assert.equal(await hint(), 'Ask JARVIS about this tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'hud-chat-input'); assert.ok((await said(page, 'focus')).length, 'the keys come back from the web page');
  if (process.env.SHOTS) for (const colorScheme of ['dark', 'light']) { await page.setViewportSize(file === 'classic.html' ? { width: 2560, height: 1440 } : { width: 1280, height: 800 }); await page.emulateMedia({ colorScheme }); await page.waitForTimeout(400); await page.screenshot({ path: path.join(process.env.SHOTS, `chip-${file.split('.')[0]}-${colorScheme}.png`) }); }
  if (process.env.SHOTS) await page.setViewportSize({ width: 1600, height: 900 });
  // going about in the tab changes nothing, and does not take the cursor again
  await page.locator('.bw-url').focus(); await state(page, [{ ...lent, url: 'https://www.youtube.com/watch?v=1' }]); assert.equal(await page.evaluate(() => document.activeElement.className), 'bw-url');
  // two lent tabs: the one in view, and the helper hears which
  const two = [lent, { ...lent, id: 2, url: 'https://b.example/' }]; done.length = 0;
  await state(page, two, { shown: 2 }); assert.match(await chip.innerText(), /^b\.example,/); await waitFor(() => done.includes('lent'));
  await state(page, [lent]);
  await page.click('#lent-chip button'); assert.deepEqual(await last(page, 'take'), { web: 'take', tab: 1 });
  await state(page, [tube]); assert.equal(await chip.isVisible(), false); assert.equal(await hint(), usual); assert.match(await toast(), /youtube\.com tab is yours alone again/);
  await state(page, [lent]); await state(page, [{ ...tube, url: 'https://other.example/' }]); assert.match(await toast(), /left youtube\.com/);
  await state(page, [lent]); await state(page, []); assert.match(await toast(), /was closed/);
  // taken back in a chat with messages, the message box is exactly as before, and the notice does not lie over it
  await page.evaluate(() => document.getElementById('chat-output').insertAdjacentHTML('beforeend', '<div class="chat-line user">hello</div>'));
  await state(page, [tube]); await box.fill('one\ntwo');
  const composer = () => page.evaluate(() => { const i = document.getElementById('hud-chat-input'); i.blur(); return [i.placeholder, i.style.height, i.value, ...['#composer-card', '#composer', '#hud-chat-input', '.composer-bar'].map((s) => JSON.stringify(document.querySelector(s).getBoundingClientRect()))]; });
  const before = await composer();
  await state(page, [lent]); await page.click('#lent-chip button'); await state(page, [tube]);
  assert.deepEqual(await composer(), before);
  await page.waitForSelector('#toast.on'); await page.waitForTimeout(300);
  const [note, dock] = [await page.locator('#toast').boundingBox(), await page.locator('#composer-dock').boundingBox()];
  assert.ok(note.y + note.height <= dock.y || note.y >= dock.y + dock.height, 'the notice lies over the message box');
  await box.fill('');
  // from another page the chat opens; in a narrow window the panel makes room for it
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))); await waitFor(() => page.evaluate(() => document.body.dataset.page === 'settings'));
  await state(page, [tube]); await state(page, [lent]); assert.equal(await page.evaluate(() => document.body.dataset.page), 'chat');
  await state(page, [tube]); await page.setViewportSize({ width: 1000, height: 800 }); await state(page, [lent]); await box.waitFor(); assert.equal(await page.evaluate(() => document.activeElement.id), 'hud-chat-input');
  assert.deepEqual(errors, []); await page.close();
});

test('the address bar, the strip and what a site calls itself', async () => {
  const page = await open('index.html'); await state(page, []);
  await page.fill('.bw-url', 'example.org'); await page.press('.bw-url', 'Enter'); await waitFor(async () => (await said(page, 'go')).length); assert.deepEqual(await last(page, 'go'), { web: 'go', url: 'https://example.org' });
  await page.evaluate(() => window.hear({ type: 'refused', url: 'x', reason: 'this site is on the deny list' })); assert.match(await page.textContent('.bw-notice'), /not opened: this site is on the deny list/);
  await state(page, [{ ...TAB, title: '<img src=x onerror="window.bad=1">' }, { ...TAB, id: 2, title: 'Two' }]); assert.equal(await page.evaluate(() => window.bad), undefined);
  assert.equal(await page.inputValue('.bw-url'), TAB.url);
  await page.locator('.bw-label').nth(1).click(); assert.deepEqual(await last(page, 'show'), { web: 'show', tab: 2 });
  await page.evaluate(() => window.hear({ type: 'key', key: 'address' })); assert.equal(await page.evaluate(() => document.activeElement.className), 'bw-url'); assert.ok((await said(page, 'focus')).length);
  assert.deepEqual(errors, []); await page.close();
});

test('an older window, and JARVIS working on the Mac, keep the picture', async () => {
  done.length = 0; const page = await open('index.html', { tabs: false }); await waitFor(() => done.includes('stream')); assert.deepEqual(await page.evaluate(() => window.said), []); await page.close();
  rig.target.set('mac', { by: 'ui' }); done.length = 0;
  const mac = await open('index.html'); await waitFor(() => done.includes('stream')); assert.equal((await said(mac, 'hello')).length, 0); await mac.close(); rig.target.set('pc', { by: 'ui' });
});
