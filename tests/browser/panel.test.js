// The panel beside the conversation, in both designs: the Overview is one narrow column, artifacts, System and Server a wide panel with its
// own saved width. Going from one to the other must not start an artifact again, move the reader, or make a control unreachable.
// Run alone: node --test --test-force-exit tests/browser/panel.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { scanLayout } from './layout-scan.js';

const VITE_PORT = 5189;
let rig; let api; let vite; let browser;

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});

after(async () => {
  await browser?.close();
  await vite?.close();
  await api?.close();
  await rig?.close();
});

const PAGE = `<button id="b" onclick="this.textContent = Number(this.textContent) + 1">0</button>${Array.from({ length: 60 }, (_, i) => `<p id="p${i}">Paragraph ${i} ${'has enough words in it to wrap onto several lines. '.repeat(8)}</p>`).join('')}`;
const LONG = { machine: 'pc', label: 'PC', hostname: 'desktop-with-a-long-host-name', os: 'Windows 11 Home 10.0.26300', user: 'someone', folder: `C:\\work\\${'a-long-folder-name-'.repeat(4)}`, project: `C:\\work\\${'a-long-project-name-'.repeat(4)}`, branch: 'feature/a-branch-with-a-rather-long-name', dirty: 3, repo: true, remote: { on: true, url: 'wss://a-long-machine-name.tail1234.ts.net:7410/ws', devices: 2 } };
const READING = { GPU_Temperature: 71, CPU_Temperature: 95, GPU_Compute_Load: 97, CPU_Load: 34, GPU_VRAM_Usage: 21.6, GPU_VRAM_Total: 24 };

for (const [name, file, ui] of [['nodes', 'index.html', 'nodes'], ['classic', 'classic.html', 'classic']]) describe(name, () => {
  let page; const errors = [];
  const on = (fn, ...args) => page.evaluate(fn, ...args);
  const width = () => on(() => Math.round(document.getElementById('workspace').getBoundingClientRect().width));
  // one of the panel's own tabs in front (the Overview alone, as it is narrow only by itself), or an artifact's
  const tab = async (id) => {
    if (!['overview', 'system', 'server'].includes(id)) { await page.click(`#workspace [data-id="${id}"] .t-label`); return; }
    await on((x) => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: x } })), id);
    if (id === 'overview') await on(() => document.querySelectorAll('.ws-tab[data-kind="info"]:not([data-id="overview"]) .t-x').forEach((x) => x.click()));
  };
  const boot = async () => { await page.goto(`http://localhost:${VITE_PORT}/${file}`); await page.waitForSelector('#target-switch:not([hidden])', { timeout: 20000 }); };

  before(async () => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(([url, token, u]) => { if (window !== window.top) return; localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.ui', u); }, [api.wsUrl, api.uiToken, ui]);
    await page.route('**/api/environment', (r) => r.fulfill({ json: LONG, headers: { 'access-control-allow-origin': '*' } }));
    await boot();
  });

  test('the Overview is 320 wide without a splitter; the wide panel is dragged, moved with the keys and remembered', async () => {
    assert.equal(await width(), 320);
    assert.equal(await page.isVisible('#ws-split'), false);
    await tab('system');
    assert.ok(await width() >= 400);
    const s = await page.locator('#ws-split').boundingBox();
    await page.mouse.move(s.x + 4, 400); await page.mouse.down(); await page.mouse.up(); // a click alone changes nothing
    const was = await width();
    await page.mouse.move(s.x + 4, 400); await page.mouse.down(); await page.mouse.move(s.x - 76, 400, { steps: 4 }); await page.mouse.up();
    const dragged = await width();
    assert.ok(Math.abs(dragged - was - 80) <= 12, `${was} to ${dragged}`);
    await page.focus('#ws-split'); await page.keyboard.press('ArrowRight');
    const wide = await width();
    assert.ok(wide < dragged && wide >= dragged - 24, `${dragged} to ${wide}`);
    await tab('overview');
    assert.equal(await width(), 320);
    await tab('server');
    assert.equal(await width(), wide);
    await boot(); // after a reload
    await tab('system');
    assert.equal(await width(), wide);
    await tab('overview');
  });

  test('an artifact keeps its state and its place while the Overview is looked at', async () => {
    await on(async (content) => { (await import('/src/core/artifacts.js')).upsertArtifact({ id: 'pg', type: 'html', title: 'A page', content }); (await import('/src/core/whiteboard.js')).openArtifact('pg'); }, PAGE);
    const f = await (await page.waitForSelector('.ws-pane:not([hidden]) .wb-frame')).contentFrame();
    await f.click('#b');
    await f.evaluate(() => { window.mark = 1; document.getElementById('p30').scrollIntoView(); scrollBy(0, 30); });
    await page.waitForTimeout(100);
    const at = () => f.evaluate(() => [window.mark, document.getElementById('b').textContent, scrollY, innerWidth]);
    const was = await at();
    const wide = await width();
    await tab('overview');
    assert.equal(await width(), wide, 'with another tab open the panel keeps its width');
    await page.waitForTimeout(150);
    await tab('pg');
    await page.waitForTimeout(150);
    assert.deepEqual(await at(), was);
    await tab('overview');
  });

  test('the conversation keeps its place while a reply is written: the reader above the end, and the newest line for who follows it', async () => {
    const words = (n) => Array.from({ length: n }, (_, i) => `Paragraph ${i} ${'has enough words in it to wrap onto more than one line in the conversation column. '.repeat(3)}`).join('\n\n');
    rig.model.script({ content: words(40) }, { content: words(400), chunk: 24, delayMs: 4 });
    const send = async (t) => { await page.fill('#hud-chat-input', t); await page.keyboard.press('Enter'); };
    await page.setViewportSize({ width: 1200, height: 800 });
    await send('one');
    await page.waitForSelector('#dock-stop', { state: 'hidden' });
    await waitFor(async () => (await page.locator('#chat-output .chat-line.assistant p').count()) >= 40);
    await send('two');
    await page.waitForSelector('#dock-stop:not([hidden])');
    await waitFor(async () => (await page.locator('#chat-output .chat-line.assistant p').count()) > 42);
    const fromEnd = () => on(() => { const o = document.getElementById('chat-output'); return Math.round(o.scrollHeight - o.scrollTop - o.clientHeight); });
    for (const id of ['system', 'overview']) { await tab(id); await page.waitForTimeout(80); assert.ok(await fromEnd() < 40, `${id}: still on the newest line (${await fromEnd()})`); }
    const box = await page.locator('#chat-output').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    await page.mouse.wheel(0, -2400);
    await page.waitForTimeout(300);
    const top = () => on(() => { const y = document.getElementById('chat-output').getBoundingClientRect().top; return [...document.querySelectorAll('#chat-output p')].find((p) => p.getBoundingClientRect().bottom > y + 1)?.textContent.slice(0, 14); });
    const line = await top();
    assert.match(line, /Paragraph/);
    for (const id of ['system', 'overview']) { await tab(id); await page.waitForTimeout(80); assert.equal(await top(), line, `${id}: the same paragraph is at the top`); }
    if (await page.isVisible('#dock-stop')) await page.click('#dock-stop');
    await page.waitForSelector('#dock-stop', { state: 'hidden' });
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('without a reading one short line stands for the meters; with one each is a line, coloured when high', async () => {
    const shown = () => page.locator('#pc-meters .metric-group:visible').count();
    await waitFor(async () => (await page.isVisible('#pc-hint')) && (await shown()) === 0);
    assert.match(await page.textContent('#pc-hint'), /not answering/);
    await on(async (d) => { const t = await import('/src/core/telemetry-view.js'); t.useTelemetrySource('server'); window.feed = setInterval(() => t.ingestTelemetry(d), 300); }, READING);
    await waitFor(async () => (await shown()) === 5);
    assert.equal(await page.isVisible('#pc-hint'), false);
    assert.deepEqual(await page.locator('#pc-meters .progress-fill').evaluateAll((b) => b.map((x) => x.dataset.level ?? '')), ['mid', 'high', 'high', 'mid', '']);
    assert.deepEqual(await page.locator('#pc-meters .m-name, #llm-ctx .m-name').evaluateAll((l) => l.filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.textContent)), [], 'no label is cut');
    // PC, Model and Environment on one 900 px high screen
    assert.ok(await on(() => document.getElementById('env-more').closest('details').getBoundingClientRect().bottom) <= 900);
  });

  test('the speed in the Model card is the open chat\'s average: after switching chats, a reload, a new reply, and "--" in a new chat', async () => {
    const seed = (title, replies) => {
      const c = rig.conversations.create();
      for (const [completionTokens, tokensPerSec] of replies) {
        rig.conversations.append(c, { role: 'user', content: title, target: 'pc' });
        rig.conversations.append(c, { role: 'assistant', content: `Reply at ${tokensPerSec}.`, target: 'pc', stats: { completionTokens, tokensPerSec } });
      }
      c.title = title; rig.conversations.save(c);
    };
    seed(`${name} two`, [[100, 10], [300, null], [900, 50]]); // 1000 tokens in 28 s; the one without a speed is left out
    seed(`${name} one`, [[200, 20]]);
    await boot();
    const shows = (v) => waitFor(async () => (await page.textContent('#llm-tps')) === v, { what: `${v} tok/s` });
    const open = (title) => page.locator('#chat-list .chat-item', { hasText: title }).click();
    await open(`${name} two`); await shows('35.7');
    await open(`${name} one`); await shows('20.0');
    await page.click('#new-chat'); await shows('--');
    await open(`${name} two`); await shows('35.7');
    await boot(); await shows('35.7'); // after a reload
    rig.model.script({ content: 'A new answer with a few words in it.', delayMs: 20 });
    await page.fill('#hud-chat-input', 'three'); await page.keyboard.press('Enter');
    await waitFor(async () => (await page.locator('#chat-output [data-tps]').count()) === 3, { what: 'the new reply has its speed' });
    const [tokens, secs] = await on(() => [...document.querySelectorAll('#chat-output [data-tps]')].reduce(([n, t], l) => [n + Number(l.dataset.tokens), t + l.dataset.tokens / l.dataset.tps], [0, 0]));
    await shows((tokens / secs).toFixed(1));
    await page.click('#new-chat'); await shows('--'); // leaves the list as the next test expects it
  });

  test('long names are cut with the whole text in a tooltip and written out under More; Change keeps the focus; every control is clear', async () => {
    await waitFor(async () => /a-long-folder/.test(await page.textContent('#env-folder')));
    assert.deepEqual(await page.locator('#env-folder .v').evaluateAll((v) => v.map((x) => x.dataset.tip)), [LONG.folder, LONG.project]);
    assert.equal(await on(() => document.getElementById('ws-overview').scrollWidth <= document.getElementById('ws-overview').clientWidth), true);
    await on(() => document.querySelectorAll('.ws-tab:not([data-id="overview"]) .t-x').forEach((x) => x.click())); // the Overview alone
    await page.focus('#env-folder .link-btn');
    await on(() => { document.dispatchEvent(new CustomEvent('jarvis:tab', { detail: { id: 'overview' } })); });
    await page.waitForTimeout(100);
    assert.equal(await on(() => document.activeElement.textContent), 'Change');
    await on(() => { document.documentElement.dataset.shell = 'tauri'; document.querySelectorAll('.p-card, .p-more, .env-tree').forEach((d) => { d.open = true; }); }); // with the desktop app's window buttons in the strip
    for (const [w, h] of [[1920, 900], [1440, 900], [1280, 600], [1101, 700], [1100, 700]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(350);
      assert.deepEqual(await on(scanLayout), [], `${w}x${h}`);
      assert.equal(await width() === 320, w > 1100, `${w}: a column, or the whole room in a narrow window`);
    }
    assert.match(await page.innerText('#env-more'), /someone[\s\S]*ts\.net/);
    assert.deepEqual(errors.filter((m) => !/sandboxed|transformCallback/.test(m)), []);
    await page.close();
  });
});
