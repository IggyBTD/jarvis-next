// The approval of a step in a program on the PC's screen: in plain words, the picture first, nothing cut off, on the desktop (both designs, light
// and dark) and on the phone. SHOTS=1 writes pictures to docs/ui-shots/computer-use/. Run alone:
//   node --test --test-force-exit tests/browser/computer-use.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5231, URL_ = `http://localhost:${VITE_PORT}`, OUT = path.join(ROOT, 'docs', 'ui-shots', 'computer-use'), shots = !!process.env.SHOTS;
let rig; let api; let vite; let browser; let picture;
before(async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(URL_); } }); api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'silent' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await browser.newPage({ viewport: { width: 1000, height: 600 } }); // a made-up window
  await p.setContent('<body style="margin:0;background:#fafafb;font:15px system-ui;color:#555"><div style="position:absolute;inset:0 auto 0 0;width:200px;background:#eef0f4;padding:20px">Example player</div><div style="margin:80px 24px 0 264px;display:grid;gap:10px"><p style="margin:0;padding:16px;background:#eceef2;border-radius:8px">Track 1</p><p style="margin:0;padding:16px;background:#eceef2;border-radius:8px;display:flex;justify-content:space-between">Track 2 <b style="font-weight:400;outline:3px dashed #3fc1b0;outline-offset:6px;border-radius:4px">Remove</b></p></div>');
  picture = `data:image/jpeg;base64,${(await p.screenshot({ type: 'jpeg', quality: 80 })).toString('base64')}`; await p.close(); if (shots) fs.mkdirSync(OUT, { recursive: true });
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const LONG = 'Escuchar esto luego. '.repeat(30).trim();
const ask = (kind) => rig.gate.requestApproval({ target: 'pc', source: 'user', ...(kind === 'app' ? { action: 'computer_use', tier: 'T2', args: { app: 'Spotify', window: 'Spotify Premium' }, summary: 'In this chat he can see its windows, click and type there. He asks again before anything that sends, pays or deletes. Esc on that computer stops him.' }
  : { action: 'computer_step', tier: 'T3', args: { app: 'Spotify', window: 'Spotify Premium', step: 'click Remove', reason: 'x', ...(kind === 'text' ? { text: LONG } : {}) }, summary: 'He asks because it may reach other people, cost money or not be undone.', screenshot: picture }) });

for (const [name, file, scheme, view] of [['nodes-dark', 'index.html', 'dark', [1280, 800]], ['nodes-light', 'index.html', 'light', [1280, 800]], ['classic', 'classic.html', 'dark', [1280, 800]], ['small', 'index.html', 'dark', [960, 600]]]) test(`desktop, ${name}: a question, its picture, buttons that say what they do`, async () => {
  const page = await browser.newPage({ viewport: { width: view[0], height: view[1] }, colorScheme: scheme }); await page.addInitScript(([ui, url, token, theme]) => { localStorage.setItem('jarvis.ui', ui); localStorage.setItem('jarvis.theme', theme); localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [file === 'classic.html' ? 'classic' : 'nodes', api.wsUrl, api.uiToken, scheme]);
  await page.goto(`${URL_}/${file}`); await page.waitForTimeout(1500);
  for (const kind of ['app', 'step', 'text']) {
    const done = ask(kind); await page.waitForSelector('#gate-dialog[open]', { timeout: 10_000 }); await page.waitForTimeout(350);
    const s = await page.evaluate(() => { const d = document.getElementById('gate-dialog'), b = d.getBoundingClientRect(), vis = (id) => { const e = document.getElementById(id); return !!e && e.getClientRects().length > 0; }, foot = d.querySelector('.gate-foot').getBoundingClientRect(); return { title: document.getElementById('gate-title').textContent, yes: document.getElementById('gate-approve').textContent, code: vis('gate-args') || vis('gate-action'), shot: vis('gate-shot'), text: d.innerText, inside: b.top >= 0 && b.bottom <= innerHeight && foot.bottom <= b.bottom + 1, focus: document.activeElement.id, wide: d.scrollWidth <= d.clientWidth }; });
    assert.equal(s.title, kind === 'app' ? 'Let JARVIS use Spotify?' : 'Let JARVIS click Remove?'); assert.equal(s.yes, kind === 'app' ? 'Allow in this chat' : 'Allow once'); assert.equal(s.code, false); assert.equal(s.shot, kind !== 'app'); assert.ok(s.inside && s.wide); assert.equal(s.focus, 'gate-deny'); if (kind === 'text') assert.ok(s.text.includes(LONG));
    if (shots) await page.screenshot({ path: path.join(OUT, `${name}-${kind}.png`) });
    if (kind === 'step') await page.keyboard.press('Escape'); else await page.click('#gate-deny'); assert.equal((await done).approved, false);
  }
  // the same question while it stands on the screen beside his pointer: one line here, the dialog only on request
  const there = () => { const gone = new AbortController(); return { gone, done: rig.gate.requestApproval({ target: 'pc', source: 'user', action: 'computer_step', tier: 'T3', args: { app: 'Spotify', window: 'Spotify Premium', step: 'click Remove', reason: 'x' }, summary: 'He asks.', screenshot: picture, onScreen: true, signal: gone.signal }) }; };
  let q = there(); await page.waitForSelector('#gate-line button'); await page.waitForTimeout(350); assert.equal(await page.isVisible('#gate-dialog'), false); assert.match(await page.textContent('#gate-line'), /^Let JARVIS click Remove\? Answer next to his pointer\./);
  assert.ok(await page.evaluate(() => { const b = document.querySelector('#gate-line button').getBoundingClientRect(), l = document.getElementById('gate-line').getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('#gate-line') && l.left >= 0 && l.right <= innerWidth; })); if (shots) await page.screenshot({ path: path.join(OUT, `${name}-line.png`) });
  q.gone.abort(); await q.done; await page.waitForFunction(() => !document.getElementById('gate-line').firstChild);
  q = there(); await page.click('#gate-line button'); await page.waitForSelector('#gate-dialog[open]'); assert.equal(await page.isVisible('#gate-line'), false); await page.click('#gate-deny'); assert.equal((await q.done).approved, false);
  // the plain form is as it was for everything else
  const mail = rig.gate.requestApproval({ target: 'pc', source: 'user', action: 'mail_send', tier: 'T2', args: { to: 'a@b.es' }, summary: 'Send it.' }); await page.waitForSelector('#gate-dialog[open]:not(.plain)'); assert.deepEqual(await page.evaluate(() => [document.getElementById('gate-approve').textContent, document.getElementById('gate-args').getClientRects().length > 0]), ['Approve', true]); await page.click('#gate-deny'); await mail;
  await page.close();
});

test('phone: the picture is not folded away, and the whole text has to be seen', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark', deviceScaleFactor: 2 }); await page.goto(`${URL_}/mobile.html#token=${api.uiToken}`); await page.waitForSelector('#m-app[data-state="online"]', { timeout: 15_000 });
  for (const kind of ['step', 'text']) {
    const done = ask(kind); await page.waitForSelector('.m-sheet.modal.open .m-appr-action'); await page.waitForTimeout(400); assert.equal(await page.textContent('.m-sheet.modal.open .m-appr-action'), 'Let JARVIS click Remove?'); assert.ok(await page.isVisible('.m-sheet.modal.open .m-appr-shot')); assert.equal(await page.isDisabled('.m-sheet.modal.open .m-primary'), kind === 'text');
    if (shots) await page.screenshot({ path: path.join(OUT, `phone-${kind}.png`) }); await page.click('.m-sheet.modal.open .m-secondary'); assert.equal((await done).approved, false); await page.waitForTimeout(400);
  }
  await page.close();
});
