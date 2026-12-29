// "Ask about this" in the app: what was pointed at stands in the message box as a card with its picture, goes only when sent, and as text alone
// when the model cannot see. SHOTS=1 writes pictures to docs/ui-shots/point-at/. Run alone:
//   node --test --test-force-exit tests/browser/point-at.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { screenMessage } from '../../server/core/screen-point.js';
import { isTainted } from '../../server/core/taint.js';

const VITE_PORT = 5242, URL_ = `http://localhost:${VITE_PORT}`, OUT = path.join(ROOT, 'docs', 'ui-shots', 'point-at'), shots = !!process.env.SHOTS;
let rig; let api; let vite; let browser; let picture;
before(async () => {
  rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(URL_); } }); api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, proxy: { '/ws': { target: api.url, ws: true }, '/api': { target: api.url } } }, logLevel: 'silent' }); await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const p = await browser.newPage({ viewport: { width: 720, height: 400 } }); // a made-up window
  await p.setContent('<body style="margin:0;background:#fafafb;font:20px system-ui;color:#555;padding:60px"><p style="padding:20px;background:#eceef2;border-radius:8px">Invoice 2041, due 14 January</p><p style="padding:20px;outline:3px solid #3fc1b0;border-radius:8px">Total 312,40 EUR</p>');
  picture = (await p.screenshot({ type: 'jpeg', quality: 80 })).toString('base64'); await p.close(); if (shots) fs.mkdirSync(OUT, { recursive: true });
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });

const point = () => api.wsApi.toLocal(screenMessage({ app: 'Excel', title: 'invoices.xlsx - Excel', name: 'Total 312,40 EUR', role: 'DataItem', value: '312,40', picture }));

for (const [name, file, scheme, sees] of [['nodes-dark', 'index.html', 'dark', true], ['nodes-light', 'index.html', 'light', false], ['classic', 'classic.html', 'dark', true]]) test(`${name}: the card, ${sees ? 'with its picture' : 'text only without vision'}`, async () => {
  const { native } = rig.model, id = rig.cfg.models.modelId; if (sees) native.vision.add(id); else native.vision.delete(id); native.loaded.set(id, 32768);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: scheme }); await page.addInitScript(([ui, url, token, theme]) => { localStorage.setItem('jarvis.ui', ui); localStorage.setItem('jarvis.theme', theme); localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); }, [file === 'classic.html' ? 'classic' : 'nodes', api.wsUrl, api.uiToken, scheme]);
  await page.goto(`${URL_}/${file}`); await page.waitForTimeout(2000);
  await waitFor(() => api.wsApi.hasLocal());
  const before = rig.model.requests.length;
  assert.ok(point()); await page.waitForSelector('.attach-chip.screen'); await page.waitForTimeout(300);
  const chip = await page.evaluate(() => { const c = document.querySelector('.attach-chip.screen'), r = c.getBoundingClientRect(), n = c.querySelector('.file-name').getBoundingClientRect(), t = c.querySelector('.file-type').getBoundingClientRect(); return { text: c.innerText, label: c.getAttribute('aria-label'), pic: !!c.querySelector('img'), focus: document.activeElement.id, covered: !document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest('.attach-chip'), clear: n.bottom - parseFloat(getComputedStyle(c.querySelector('.file-name')).paddingBottom) <= t.top + 1 && n.height > 8 }; });
  assert.equal(chip.pic, sees); assert.equal(chip.focus, 'hud-chat-input'); assert.equal(chip.covered, false); assert.ok(chip.clear, 'name above the badge'); assert.match(chip.label, /Total 312,40 EUR \(Excel\)/); assert.equal(/Text only/.test(chip.text), !sees);
  assert.equal(rig.model.requests.length, before, 'nothing is sent by pointing');
  if (shots) await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  await page.fill('#hud-chat-input', 'Is this right?'); await page.press('#hud-chat-input', 'Enter');
  await waitFor(() => rig.model.requests.length > before, { timeout: 10_000 });
  const sent = JSON.stringify(rig.model.requests[before]); assert.match(sent, /Program: Excel/); assert.equal(sent.includes('data:image/jpeg;base64,'), sees);
  await waitFor(() => rig.conversations.list().some((c) => rig.conversations.get(c.id).messages.some((m) => /from=\\?"screen/.test(m.content))));
  for (const c of rig.conversations.list()) assert.ok(isTainted(rig.conversations.get(c.id).taint));
  await page.close();
});
