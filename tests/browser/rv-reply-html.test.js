// From the review of 2026-12-29 (docs/decisions.md, RV): what a reply is made of can never look like, or work as, a part of the app. In real
// Chromium, with the real sanitiser. Run alone: node --test --test-force-exit tests/browser/rv-reply-html.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5236;
let vite; let browser; let page;
before(async () => {
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(`http://localhost:${VITE_PORT}/blank.html`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/src/ui/mobile.css"><link rel="stylesheet" href="/src/ui/chat.css"></head><body><button id="app-menu" style="position:absolute;top:4px;left:4px;width:40px;height:40px">menu</button><div id="reply" class="md" style="margin-top:60px"></div></body></html>' }));
  await page.goto(`http://localhost:${VITE_PORT}/blank.html`);
});
after(async () => { await browser?.close(); await vite?.close(); });
const draw = (md) => page.evaluate(async (t) => { const { renderMarkdown } = await import('/src/core/markdown.js'); const d = document.getElementById('reply'); d.innerHTML = renderMarkdown(t); return d.innerHTML; }, md);
const count = (sel) => page.evaluate((s) => document.querySelectorAll(`#reply ${s}`).length, sel);

test('a fake PIN sheet, approval card or button is only words', async () => {
  const html = await draw([
    '<div class="m-sheet open"><div class="m-scrim"></div><section class="m-panel">Enter your PIN <input class="m-pin" type="password"><button class="m-primary">Approve</button></section></div>',
    '<div class="tool-card approval"><div class="tc-bar"><button class="tc-btn">Allow</button><button class="tc-btn">Deny</button></div></div>',
    'Read on: <button class="chat-regen" popovertarget="x">Show more</button> <div popover id="x">over all</div>',
    '<form id="gate-approve" name="send-btn"><select><option>one</option></select><textarea id="hud-chat-input"></textarea></form><dialog open>hello</dialog>',
  ].join('\n\n'));
  for (const sel of ['input', 'button', 'form', 'select', 'textarea', 'dialog', '[class]', '[id]', '[name]', '[popover]', '[popovertarget]']) assert.equal(await count(sel), 0, `${sel} in ${html}`);
  assert.match(html, /Enter your PIN/); // the words stay
  assert.equal(await page.evaluate(() => document.elementFromPoint(20, 20).id), 'app-menu');
});

test('nothing in a reply leaves its place, whatever property is used', async () => {
  const over = 'background:#fff;width:390px;height:844px';
  for (const s of ['position:fixed;inset:0', 'position:absolute;top:0;left:0', 'position:relative;top:-300px', 'translate:0 -300px', 'transform:translateY(-300px)', 'scale:9', 'margin-top:-300px', 'zoom:9', 'inset:0;position:sticky', 'float:left;margin:0 0 0 -99px', 'position:relative;top:calc(0px - 300px)', 'margin-top:calc(0px - 300px)', 'offset-path:none;offset-position:0 0;rotate:90deg', 'height:0;outline:900px solid #fff', 'height:0;box-shadow:0 0 0 900px #fff']) {
    await draw(`<div style="${over};${s}">x</div>`);
    assert.equal(await page.evaluate(() => document.elementFromPoint(20, 20).id), 'app-menu', s);
    const styles = await page.evaluate(() => { const c = getComputedStyle(document.querySelector('#reply div')); return [c.position, c.transform, c.translate, c.outlineWidth === '900px', c.boxShadow.includes('900px')].join(); });
    assert.equal(styles, 'static,none,none,false,false', s);
  }
  assert.match(await draw('<span style="color:red;font-weight:bold;background-color:#eee">x</span>'), /color: ?red/); // colour and weight stay
});

test('what the app draws itself is still there: code with its Copy button, maths, task lists, tables, diagrams', async () => {
  const html = await draw('```js\nconst a = "<button class=\'x\'>";\n```\n\n$\\frac{a}{b}$ and `x`\n\n- [x] done\n- [ ] open\n\n| a | b |\n|:-:|---|\n| 1 | 2 |\n\n<kbd>Ctrl</kbd> <details><summary>more</summary>text</details>');
  assert.equal(await count('.code-box .copy-btn'), 1); assert.ok(await count('.hljs-keyword') >= 1); assert.equal(await count('code.hljs.language-js'), 1);
  assert.ok(await count('.katex .mfrac') >= 1); assert.equal(await count('li input[type=checkbox][disabled]'), 2); assert.equal(await count('td'), 2); assert.equal(await count('details summary'), 1);
  assert.ok(!/data-own/.test(html), 'the mark of the app\'s own elements is never in the page');
  assert.equal(await count('.copy-btn [data-icon="copy"]'), 1);
});

test('the mark cannot be guessed or written by the model', async () => {
  await draw('<button data-own="1" class="tc-btn">a</button> <button data-own class="tc-btn">b</button> <span data-own="undefined" class="m-sheet">c</span>');
  assert.equal(await count('button'), 0); assert.equal(await count('[class]'), 0);
});

test('a diagram keeps its inner references, under names that cannot meet one of the app', async () => {
  const html = await draw('```svg\n<svg viewBox="0 0 100 50" class="m-sheet"><defs><linearGradient id="hud-chat-input"><stop offset="0" stop-color="#123"/></linearGradient><marker id="arrow" viewBox="0 0 9 9"><path d="M0 0L9 5L0 9z"/></marker></defs><rect id="gate-approve" class="m-panel" width="90" height="40" fill="url(#hud-chat-input)"/><path d="M0 0L9 9" marker-end="url(#arrow)" style="fill:none;stroke:#111"/><text class="th c-teal" style="position:fixed">x</text></svg>\n```');
  assert.equal(await count('svg .m-panel, svg.m-sheet'), 0); assert.equal(await count('svg text.th.c-teal'), 1, 'its own few classes stay');
  assert.equal(await page.evaluate(() => !!(document.getElementById('hud-chat-input') || document.getElementById('gate-approve'))), false);
  const ok = await page.evaluate(() => { const s = document.querySelector('#reply figure.diagram svg'); const id = (v) => /#([^)"']+)/.exec(v ?? '')?.[1]; return [s.querySelector('rect').getAttribute('fill'), s.querySelector('path[marker-end]').getAttribute('marker-end')].map((v) => !!s.querySelector(`[id="${id(v)}"]`)); });
  assert.deepEqual(ok, [true, true], html);
  assert.match(html, /stroke: ?(#111|rgb\(17, 17, 17\))/); assert.ok(!/position/.test(html));
});
