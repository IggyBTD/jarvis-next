// The maximize button of an artifact in the panel, in both designs: it fills the window from where it is, so nothing in it starts again
// (sliders, a page's own state, the reading place), and the button, Esc or anything that takes the artifact away brings the panel back.
// Run alone: node --test --test-force-exit tests/browser/maximize.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5196;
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

const words = (i) => `Paragraph ${i} ${'has enough words in it to wrap onto several lines in the panel and onto fewer in the window. '.repeat(4)}`;
const ARTIFACTS = {
  plot: { type: 'chart', title: 'Sine wave', content: '{"type":"function","functions":["a*sin(b*x)"],"x":{"min":-6,"max":6},"params":{"a":{"value":1,"min":0,"max":3},"b":{"value":1,"min":0,"max":4}}}' },
  page: { type: 'html', title: 'A page', content: `<button id="b" onclick="this.textContent = Number(this.textContent) + 1">0</button>${Array.from({ length: 60 }, (_, i) => `<p id="p${i}">${words(i)}</p>`).join('')}` },
  own: { type: 'html', title: 'Uses Esc itself', content: '<button id="b">x</button><script>addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); document.title = "used"; } }, true)</script>' },
  svg: { type: 'svg', title: 'A drawing', content: '<svg viewBox="0 0 10 10" width="200"><rect width="10" height="10" fill="teal"/></svg>' },
  doc: { type: 'markdown', title: 'Document', content: Array.from({ length: 60 }, (_, i) => `## Section ${i}\n\n${words(i)}`).join('\n\n') },
  table: { type: 'table', title: 'Table', content: JSON.stringify({ columns: ['n', 'square'], rows: Array.from({ length: 200 }, (_, i) => [i, i * i]) }) },
  code: { type: 'code', lang: 'js', title: 'Code', content: Array.from({ length: 300 }, (_, i) => `const line${i} = ${i}; // ${'x'.repeat(i % 90)}`).join('\n') },
};

for (const [name, file, ui] of [['nodes', 'index.html', 'nodes'], ['classic', 'classic.html', 'classic']]) describe(name, () => {
  let page; const errors = [];
  const on = (fn, ...args) => page.evaluate(fn, ...args);
  const open = async (id) => {
    await on(async ([key, a]) => {
      (await import('/src/core/artifacts.js')).upsertArtifact({ id: key, ...a });
      (await import('/src/core/whiteboard.js')).openArtifact(key);
    }, [id, ARTIFACTS[id]]);
    await page.waitForSelector('.ws-pane:not([hidden]) .av-body > *');
    await page.waitForTimeout(300);
  };
  const button = () => page.locator('.ws-pane:not([hidden]) .av-bar .av-btn').last();
  const isFull = () => on(() => {
    const av = document.querySelector('.av.is-full');
    const r = av?.getBoundingClientRect();
    return !!r && r.left === 0 && r.top === 0 && r.width === innerWidth && r.height === innerHeight && [...document.querySelectorAll('#sidebar, #center-workspace, #ws-head')].every((e) => e.inert);
  });
  const isPanel = () => on(() => !document.querySelector('.av.is-full, [inert]') && !document.body.classList.contains('av-full'));
  const frame = async () => (await page.waitForSelector('.ws-pane:not([hidden]) .wb-frame')).contentFrame();
  const topText = () => on(() => { // the words at the top edge of the reading area
    const b = document.querySelector('.ws-pane:not([hidden]) .av-body').getBoundingClientRect();
    return document.caretRangeFromPoint(b.left + b.width / 2, b.top + 1).startContainer.textContent.slice(0, 24);
  });
  const scrollTop = () => on(() => document.querySelector('.ws-pane:not([hidden]) .av-body').scrollTop);

  before(async () => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(([url, token, u]) => { if (window !== window.top) return; localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.ui', u); }, [api.wsUrl, api.uiToken, ui]);
    await page.goto(`http://localhost:${VITE_PORT}/${file}`);
    await page.waitForSelector('#target-switch:not([hidden])', { timeout: 20000 });
  });

  test('a plot fills the window and comes back with its sliders where they were, in the same frame', async () => {
    await open('plot');
    const f = await frame();
    await f.waitForSelector('.row');
    await f.evaluate(() => { window.mark = 1; });
    await f.locator('input.val').nth(0).fill('2.5');
    await f.locator('input.val').nth(0).press('Enter');
    assert.equal(await button().getAttribute('aria-label'), 'Maximize');
    await button().click();
    assert.equal(await isFull(), true);
    assert.equal(await button().getAttribute('aria-label'), 'Restore (Esc)');
    assert.equal(await button().getAttribute('aria-pressed'), 'true');
    assert.equal(await button().evaluate((b) => b === document.activeElement), true, 'focus stays on the button');
    assert.deepEqual(await f.evaluate(() => [window.mark, document.querySelector('.row input[type=range]').value, innerWidth]), [1, '2.5', 1440]);
    await f.locator('input[type=range]').nth(1).fill('3');
    await button().click();
    assert.equal(await isPanel(), true);
    assert.equal(await button().evaluate((b) => b === document.activeElement), true);
    assert.deepEqual(await f.evaluate(() => [window.mark, ...[...document.querySelectorAll('.row input[type=range]')].map((i) => i.value)]), [1, '2.5', '3']);
  });

  test('a page keeps its state and its place, and Esc pressed inside the frame restores', async () => {
    await open('page');
    const f = await frame();
    await f.click('#b'); await f.click('#b');
    await f.evaluate(() => { document.getElementById('p30').scrollIntoView(); scrollBy(0, 30); });
    await page.waitForTimeout(100);
    const at = () => f.evaluate(() => ({ y: scrollY, p: document.elementFromPoint(innerWidth / 2, 12).id, n: document.getElementById('b').textContent }));
    const was = await at();
    assert.equal(was.p, 'p30');
    await button().click();
    await page.waitForTimeout(150);
    const wide = await at();
    assert.deepEqual([wide.p, wide.n], ['p30', '2'], 'the same paragraph is at the top although the text rewrapped');
    assert.notEqual(wide.y, was.y);
    await f.evaluate(() => document.getElementById('b').focus({ preventScroll: true }));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.av.is-full'));
    await page.waitForTimeout(150);
    assert.deepEqual(await at(), was, 'back exactly where it was');
    assert.equal(await isPanel(), true);
    assert.equal(await button().evaluate((b) => b === document.activeElement), true);
  });

  test('Esc works from a drawing too (its frame runs no other script); a page that uses Esc keeps it; only this frame may ask', async () => {
    await open('svg');
    await button().click();
    await page.mouse.click(720, 500); // the focus goes into the frame
    assert.equal(await on(() => document.activeElement.className), 'wb-frame');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.av.is-full'));
    await open('own');
    await button().click();
    const f = await frame();
    await f.focus('#b');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    assert.equal(await f.evaluate(() => document.title), 'used');
    assert.equal(await isFull(), true);
    await on(() => window.postMessage({ jarvis: 'restore' }, '*')); // not from the frame
    await page.waitForTimeout(100);
    assert.equal(await isFull(), true);
    await button().focus();
    await page.keyboard.press('Escape');
    assert.equal(await isPanel(), true);
  });

  test('a document, a table and the source keep their place, there and back', async () => {
    for (const [id, y] of [['doc', 3333], ['table', 1500], ['code', 2000]]) {
      await open(id);
      await on((top) => { document.querySelector('.ws-pane:not([hidden]) .av-body').scrollTop = top; }, y);
      const [text, was] = [await topText(), await scrollTop()];
      await button().click();
      assert.equal(await topText(), text, `${id}: the same words are at the top`);
      if (id === 'doc') assert.notEqual(await scrollTop(), was, 'the text rewrapped');
      await page.keyboard.press('Escape');
      assert.equal(await scrollTop(), was, `${id}: back exactly where it was`);
    }
  });

  test('what is underneath cannot be reached with Tab, and an open menu takes Esc first', async () => {
    await open('doc');
    await button().click();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      assert.equal(await on(() => !!document.activeElement.closest('#sidebar, #center-workspace, #ws-head, #ws-split')), false);
    }
    await page.click('.av.is-full .av-body', { button: 'right' });
    assert.equal(await page.isVisible('#app-menu'), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('#app-menu'), false);
    assert.equal(await isFull(), true);
    await page.waitForFunction(() => !document.activeElement.closest('#app-menu')); // the browser takes the focus off the hidden menu a frame later
    await page.keyboard.press('Escape');
    assert.equal(await isPanel(), true);
  });

  test('it restores by itself when its tab closes, another opens, the page changes, the panel hides or the board changes; a new version stays', async () => {
    const leaves = async (what, act) => {
      await open('doc');
      await button().click();
      assert.equal(await isFull(), true, `full before: ${what}`);
      await act();
      assert.equal(await isPanel(), true, `restored: ${what}`);
    };
    const wb = (fn, ...a) => on(async ([f, args]) => { await (await import('/src/core/whiteboard.js'))[f](...args); }, [fn, a]);
    await leaves('another tab', () => wb('openArtifact', 'table'));
    await leaves('the System tab', () => page.keyboard.press('Control+i'));
    await leaves('the board', () => wb('applyBoardSpec', { panels: ['doc'] }));
    await leaves('the panel', () => page.keyboard.press('Control+b'));
    await leaves('the page', () => page.keyboard.press('Control+,'));
    await leaves('the tab', () => wb('closePanelById', 'doc'));
    await open('doc');
    await button().click();
    await on(async () => { (await import('/src/core/artifacts.js')).upsertArtifact({ id: 'doc', type: 'markdown', title: 'Document', content: 'New version' }); (await import('/src/core/whiteboard.js')).openArtifact('doc', { auto: true }); });
    await page.waitForFunction(() => document.querySelector('.av.is-full .wb-doc')?.textContent.trim() === 'New version');
    assert.equal(await isFull(), true);
    await page.keyboard.press('Escape');
  });

  test('it works on the Code page and in a narrow window', async () => {
    await page.click('.mode-btn[data-page="code"]');
    await open('plot');
    await button().click();
    assert.equal(await isFull(), true);
    await page.keyboard.press('Escape');
    assert.equal(await isPanel(), true);
    await page.setViewportSize({ width: 720, height: 700 });
    await button().click();
    assert.equal(await isFull(), true);
    await page.keyboard.press('Escape');
    assert.equal(await isPanel(), true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('.mode-btn[data-page="chat"]');
  });

  test('an approval opens above a maximized artifact, its Esc denies, and the artifact stays', async () => {
    await open('plot');
    rig.model.script({ toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] }, { content: 'Okay.' });
    await on(() => { // send and maximize in one go, before the request can arrive
      const input = document.getElementById('hud-chat-input');
      input.value = 'close notes';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('send-btn').click();
      [...document.querySelectorAll('.ws-pane:not([hidden]) .av-bar .av-btn')].at(-1).click();
    });
    await page.waitForSelector('#gate-dialog[open]');
    assert.equal(await isFull(), true);
    assert.equal(await on(() => { const r = document.getElementById('gate-deny').getBoundingClientRect(); return document.elementFromPoint(r.left + 8, r.top + 8).id; }), 'gate-deny');
    assert.equal(await on(() => document.activeElement.id), 'gate-deny');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('gate-dialog').open);
    assert.equal(await isFull(), true, 'that Esc only answered the request');
    assert.equal(rig.pc.calls.filter((c) => c.name === 'close_app' && !c.dryRun).length, 0);
    await page.keyboard.press('Escape');
    assert.equal(await isPanel(), true);
    assert.deepEqual(errors.filter((m) => !/sandboxed/.test(m)), []);
    await page.close();
  });
});
