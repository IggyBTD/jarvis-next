// What the new shell does when you use it (the layout is checked in ui-layout.test.js): folders, dragging a chat into one, search,
// the title menu, the panel's tabs, the Plan chip in Code, Settings and Scheduled. Run alone: node --test tests/browser/ui-shell.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5197;
let rig; let api; let vite; let browser; let page; const errors = [];

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token]) => { try { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.theme', 'dark'); localStorage.setItem('jarvis.christmas', 'off'); /* its snow is a loop of its own (christmas.test.js) */ } catch { /* storage blocked */ } }, [api.wsUrl, api.uiToken]);
  await page.goto(`http://localhost:${VITE_PORT}`);
  await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
});

after(async () => {
  await browser?.close();
  await vite?.close();
  await api?.close();
  await rig?.close();
});

// a drag with the pointer (the sidebar does not use the webview's drag and drop)
async function dragTo(from, to) {
  const a = await page.locator(from).boundingBox();
  const z = await page.locator(to).boundingBox();
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 50, a.y + a.height / 2 - 8, { steps: 4 });
  await page.mouse.move(z.x + 60, z.y + z.height / 2, { steps: 12 });
  await page.mouse.up();
}
const send = async (text) => { await page.waitForSelector('#dock-stop', { state: 'hidden' }); await page.fill('#hud-chat-input', text); await page.keyboard.press('Enter'); };

test('the empty chat page: the big mesh is the centrepiece and the group stays centred; it turns by itself, a click moves it, and it stops when the page is hidden', async () => {
  const g = await page.evaluate(() => {
    const h = document.querySelector('#chat-empty canvas.hero').getBoundingClientRect();
    const c = document.getElementById('composer-dock').getBoundingClientRect();
    const pane = document.getElementById('chat-stack').getBoundingClientRect();
    return { size: h.width, mid: (h.top + c.bottom) / 2, paneMid: (pane.top + pane.bottom) / 2, cx: h.left + h.width / 2, paneCx: pane.left + pane.width / 2 };
  });
  assert.ok(g.size >= 150, `the mesh is big (${g.size})`);
  assert.ok(Math.abs(g.mid - g.paneMid) < 90, `mesh, greeting and card are centred together (${Math.round(g.mid)} vs ${Math.round(g.paneMid)})`);
  assert.ok(Math.abs(g.cx - g.paneCx) < 4, 'the mesh is on the centre line');
  await page.evaluate(() => {
    const cv = document.querySelector('#chat-empty canvas.hero');
    window.__sig = () => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let s = 0; for (let k = 3; k < d.length; k += 4) s += d[k] * (((k >> 2) % 251) + 1); return s; };
    window.__frames = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => { window.__frames++; return raf(f); };
  });
  const sig = () => page.evaluate(() => window.__sig());
  // it turns on its own, with nothing touching it
  await page.waitForTimeout(3000); // past the intro
  const a1 = await sig();
  await page.evaluate(() => { window.__frames = 0; });
  await page.waitForTimeout(1000);
  assert.notEqual(await sig(), a1, 'the logo keeps turning by itself');
  assert.ok((await page.evaluate(() => window.__frames)) > 20, 'the loop runs while the logo is on screen');
  // a click makes it jump
  const box = await page.locator('#chat-empty canvas.hero').boundingBox();
  const base = await sig();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(150);
  assert.notEqual(await sig(), base, 'a click changed the picture');
  // the empty page goes away (a chat starts): the loop ends
  await page.evaluate(() => { document.getElementById('chat-empty').style.display = 'none'; });
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__frames = 0; });
  await page.waitForTimeout(1000);
  assert.ok((await page.evaluate(() => window.__frames)) < 20, 'hidden: no animation loop');
  await page.evaluate(() => { document.getElementById('chat-empty').style.display = ''; });
});

test('a new chat shows the greeting and the input card together, in the middle; after a message the card is at the bottom', async () => {
  const empty = await page.evaluate(() => { const g = document.getElementById('chat-empty').getBoundingClientRect(); const c = document.getElementById('composer-dock').getBoundingClientRect(); return { greetingAbove: g.bottom <= c.top, cardMid: c.top > 150 && c.bottom < innerHeight - 150 }; });
  assert.deepEqual(empty, { greetingAbove: true, cardMid: true });
  rig.model.script({ content: 'Hello.' });
  await send('hello');
  await page.waitForSelector('#chat-output .chat-line.assistant');
  await page.evaluate(() => Promise.all(document.getElementById('composer-dock').getAnimations().map((a) => a.finished))); // it glides there in a quarter of a second, and the reply can be quicker
  const after = await page.evaluate(() => document.getElementById('composer-dock').getBoundingClientRect().bottom);
  assert.ok(after > 800, `the card sits at the bottom (${after})`);
  // what the reply cost the local model is shown under it and counted in the panel
  await page.waitForSelector('#chat-output .chat-line.assistant .chat-stats');
  assert.match(await page.textContent('#chat-output .chat-line.assistant .chat-stats'), /\d+ tokens/);
  await page.click('.p-more > summary');
  await waitFor(async () => /Replies\s*1/.test(await page.textContent('#llm-speed-rows')));
  assert.equal((await page.textContent('#llm-name')).trim(), 'Bonsai 2.5'); // the title is the name, not the file name
});

test('folders: add one and name it, drag a chat into it, it opens to show the chat, the count follows, drag it back to Recents', async () => {
  await page.waitForSelector('#chat-list .chat-item');
  await page.click('#folder-add');
  await page.fill('#chat-list .folder-item input', 'Work');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#chat-list .folder-item .ci-name');
  assert.equal((await page.textContent('#chat-list .folder-item .ci-name')).trim(), 'Work');
  await dragTo('#chat-list .chat-item', '#chat-list .folder-item');
  await waitFor(async () => (await page.locator('#chat-list .chat-row.in-folder').count()) === 1);
  assert.equal((await page.textContent('#chat-list .folder-item .ci-count')).trim(), '1');
  await dragTo('#chat-list .chat-row.in-folder .chat-item', '#chat-list .list-label:has-text("Recents")');
  await waitFor(async () => (await page.locator('#chat-list .chat-row.in-folder').count()) === 0);
});

test('search narrows the list to every chat that matches, and Ctrl+K opens it', async () => {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  if (await page.locator('#page-chats').count()) { // the nodes design: Search is a page that lists every chat
    await page.waitForSelector('#page-chats', { state: 'visible' });
    await page.fill('#chats-q', 'zzzz-nothing');
    assert.match(await page.textContent('#chats-list'), /No chats match/);
    await page.fill('#chats-q', 'hello');
    await waitFor(async () => (await page.locator('#chats-list .chats-row').count()) >= 1);
    await page.click('.mode-btn[data-page="chat"]'); // back to the conversation for the next tests
    return;
  }
  await page.waitForSelector('#chat-search:not([hidden])');
  await page.fill('#chat-search', 'zzzz-nothing');
  assert.match(await page.textContent('#chat-list'), /No chat matches/);
  await page.fill('#chat-search', 'hello');
  assert.ok(await page.locator('#chat-list .chat-item').count() >= 1);
  await page.click('#chat-search-btn');
  assert.equal(await page.isHidden('#chat-search'), true);
});

test('the title menu and the row\'s more button open the chat menu', async () => {
  await page.click('#chat-title-btn');
  await page.waitForSelector('#app-menu:not([hidden])');
  assert.match(await page.textContent('#app-menu'), /Rename[\s\S]*Pin to top[\s\S]*Delete/);
  await page.keyboard.press('Escape');
  await page.hover('#chat-list .chat-row');
  await page.click('#chat-list .chat-row .ci-more');
  await page.waitForSelector('#app-menu:not([hidden])');
  assert.match(await page.textContent('#app-menu'), /Export as Markdown/);
  await page.keyboard.press('Escape');
});

test('the panel: the cards of the Overview fold; outputs lists files by type and a click shows the raw code', async () => {
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: 'overview' } }))); // an earlier test may have left System or Server on screen
  assert.deepEqual(await page.locator('details.p-card').evaluateAll((d) => d.map((x) => x.dataset.card)), ['pc', 'model', 'env', 'changes', 'outputs', 'tasks']);
  await page.click('[data-card="pc"] > summary'); // a card folds and opens again
  await page.waitForSelector('#pc-meters', { state: 'hidden' }); // it folds over 200 ms
  assert.match(await page.innerText('#pc-sub'), /^GPU: \S+C\s+CPU: \S+C$/); // folded, the card shows its one line
  await page.evaluate(() => document.querySelectorAll('details.p-card').forEach((d) => { d.open = false; }));
  assert.equal((await page.innerText('#llm-sum')).trim(), 'Bonsai 2.5');
  assert.match(await page.innerText('#cli-changes-count'), /^\+\d+\s+-\d+$/);
  assert.match(await page.innerText('#out-count'), /^\d+$/);
  assert.match(await page.innerText('#bg-count'), /^\d+ running$/);
  assert.equal(await page.$eval('#cli-changes-count .plus', (e) => getComputedStyle(e).color) !== await page.$eval('#cli-changes-count .minus', (e) => getComputedStyle(e).color), true); // green and red  await page.click('[data-card="pc"] > summary');
  await page.click('[data-card="pc"] > summary');
  await page.waitForSelector('#pc-meters'); // and opens again
  rig.model.script({ content: 'Done.\n\n<jarvis-artifact id="pg" type="html" title="A page">\n<!doctype html><body><h1>hi</h1></body>\n</jarvis-artifact>' });
  await send('make a page');
  await page.waitForSelector('#ws-tabs [data-id="pg"]');
  await page.click('#ws-tabs [data-id="pg"] .t-x');
  assert.equal(await page.locator('#ws-tabs [data-id="pg"]').count(), 0);
  await page.evaluate(() => { document.querySelector('[data-card="outputs"]').open = true; });
  await page.waitForSelector('#out-list .out-file');
  assert.match(await page.textContent('#out-list'), /HTML pages[\s\S]*pg\.html/); // sorted by type, the file named by its type
  await page.click('#out-list .out-group > summary'); // a type folds
  await page.waitForSelector('#out-list .out-file', { state: 'hidden' });
  await page.click('#out-list .out-group > summary');
  await page.click('#out-list .out-file'); // a click shows the raw code
  await page.waitForSelector('#out-viewer:not([hidden])');
  assert.match(await page.textContent('#out-body'), /<h1>hi<\/h1>|&lt;h1&gt;|h1/);
  await page.click('#out-back');
  await page.waitForSelector('#out-list .out-file');
  for (const [id, pane, text] of [['pc', '#pc-meters', /GPU temp[\s\S]*CPU temp[\s\S]*GPU compute load[\s\S]*GPU VRAM[\s\S]*CPU compute load/], ['llm', '#llm-ctx', /Context used/], ['tasks', '#bg-list', /Nothing running/], ['env', '#env-branch', /Current\s*main/]]) {
    await waitFor(async () => text.test(await page.textContent(pane)));
  }
  assert.match(await page.textContent('#env-remote'), /Status\s*on/);
  assert.match(await page.textContent('#env-pc'), /pc-host/);
});

test('Chat and Code: the permission mode shows under the input on both (five modes, Auto first), plus is left of the input and the mic right of it; the changes and tasks cards are in the panel', async () => {
  assert.equal(await page.isVisible('#mode-chip'), true);
  assert.equal((await page.textContent('#mode-chip')).trim(), 'Auto'); // the default
  await page.click('.mode-btn[data-page="code"]');
  assert.equal(await page.isVisible('#mode-chip'), true);
  const box = (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
  const [plus, input, mic, bar, model, mode] = await Promise.all(['#dock-attach', '#hud-chat-input', '#dock-mic', '.composer-bar', '#model-chip', '#mode-chip'].map(box));
  assert.ok(plus.r <= input.l && input.r <= mic.l, 'plus, input, mic from left to right');
  assert.ok(mode.t >= input.b && mode.l < model.l, 'the mode is under the input, before the model');
  // the project folder and its branch are under the input, on the left
  await page.waitForSelector('#bar-env:not([hidden])');
  const env = await box('#bar-env');
  assert.ok(env.t >= input.b && env.r <= mode.l, 'folder and branch, then the mode');
  assert.ok((await page.textContent('#bar-folder')).trim());
  // the context is a ring; its numbers open on a click and Escape closes them
  assert.equal((await page.textContent('#ctx-meter')).trim(), '');
  rig.model.native.loaded.clear(); rig.model.native.loaded.set('ternary-bonsai-2.5-27b', 98304);
  await page.waitForSelector('#ctx-wrap:not([hidden])', { timeout: 15_000 });
  await page.click('#ctx-meter');
  assert.match(await page.textContent('#ctx-numbers'), /\d[\d,]* tokens/);
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#ctx-pop'), false);
  // internet access is a toggle in the plus menu, which stays open
  await page.click('#dock-attach');
  assert.equal(await page.getAttribute('#dock-web', 'aria-checked'), 'true');
  await page.click('#dock-web');
  assert.equal(await page.getAttribute('#dock-web', 'aria-checked'), 'false');
  await page.click('#dock-web');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#attach-menu'), false);
  await page.click('#mode-chip');
  assert.deepEqual(await page.locator('#mode-menu [data-mode]').evaluateAll((b) => b.map((x) => x.textContent.split(/(?=[A-Z][a-z]+ )/)[0].trim().slice(0, 6))), ['Auto', 'Manual', 'Accept', 'Plan', 'Bypass']);
  await page.click('#mode-menu [data-mode="plan"]');
  await page.waitForFunction(() => document.getElementById('mode-chip').textContent.trim() !== 'Auto', null, { timeout: 3000 }); // it changes on the server's word, not on the click
  assert.equal((await page.textContent('#mode-chip')).trim(), 'Plan');
  await page.click('#mode-chip'); await page.click('#mode-menu [data-mode="auto"]');
  for (const id of ['changes', 'tasks']) assert.equal(await page.isVisible(`[data-card="${id}"]`), true);
  await page.click('.mode-btn[data-page="chat"]');
});

test('Settings has Appearance, with commands and shortcuts beside it; the sidebar buttons are one even list; Scheduled shows the digest and the background tasks', async () => {
  const rows = await page.locator('#sidebar .nav-group .nav-item:visible').evaluateAll((l) => l.map((b) => b.getBoundingClientRect()).map((r) => [r.top, r.bottom]));
  assert.equal(new Set(rows.slice(1).map(([top], i) => Math.round(top - rows[i][1]))).size, 1, 'the same gap between every two');
  await page.click('#side-foot [data-page="settings"]');
  await page.click('#set-nav [data-to="appearance"]');
  await page.waitForSelector('#page-settings [data-section="appearance"]:not([hidden])');
  assert.match(await page.textContent('#page-settings [data-section="shortcuts"]'), /Slash commands[\s\S]*Keyboard shortcuts[\s\S]*Ctrl\+K/);
  await page.click('#theme-seg [data-theme="light"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.click('#theme-seg [data-theme="dark"]');
  await page.click('#sidebar [data-page="scheduled"]');
  assert.match(await page.textContent('#sched-root'), /Morning digest[\s\S]*Reminders you missed[\s\S]*Background tasks/);
  await page.click('.mode-btn[data-page="chat"]');
});

test('the chat / code switch: a rounded rectangle with a thumb that can be seen, lying exactly on the page in use; the icons stay still', async () => {
  const look = () => page.evaluate(() => {
    const at = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
    const lum = (s) => { const [r, g, b] = getComputedStyle(document.querySelector(s)).backgroundColor.match(/[\d.]+/g).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [a, b] = [lum('.mode-thumb'), lum('.mode-switch')].sort((x, y) => y - x);
    return { thumb: at('.mode-thumb'), on: at('.mode-btn[aria-pressed="true"]'), track: at('.mode-switch'), corner: parseFloat(getComputedStyle(document.querySelector('.mode-switch')).borderRadius), seen: (a + 0.05) / (b + 0.05) };
  });
  for (const id of ['chat', 'code', 'chat']) {
    await page.click(`.mode-btn[data-page="${id}"]`);
    await page.waitForTimeout(300);
    const s = await look();
    assert.deepEqual(s.thumb, s.on, id);
    await page.mouse.down(); await page.waitForTimeout(120);
    assert.deepEqual(await page.locator('.mode-btn[aria-pressed="true"]').evaluate((b) => [b, ...b.querySelectorAll('*')].filter((n) => getComputedStyle(n).transform !== 'none' || getComputedStyle(n).animationName !== 'none').length), 0, 'nothing in the button moves, hovered or pressed');
    await page.mouse.up();
    assert.ok(s.corner < s.track[3] / 3, 'corners, not a pill');
    assert.ok(s.seen > 1.35, `the thumb stands out from its track (${s.seen.toFixed(2)})`);
  }
});

test('every toggle has a capsule for a thumb, and no text box invites the browser writing assistant', async () => {
  const r = await page.evaluate(() => [...document.querySelectorAll('input[role="switch"], .switch')].map((n) => { const t = getComputedStyle(n, '::after'); return parseFloat(t.width) / parseFloat(t.height); }));
  assert.ok(r.length >= 3 && r.every((x) => x > 1.3), JSON.stringify(r));
  assert.equal(await page.getAttribute('#hud-chat-input', 'writingsuggestions'), 'false');
});

test('the plus opens a menu of places to add a file from', async () => {
  await page.click('.mode-btn[data-page="chat"]');
  assert.match(await page.getAttribute('#dock-attach .icon', 'data-icon'), /plus/);
  await page.click('#dock-attach');
  await page.waitForSelector('#attach-menu:not([hidden])');
  assert.match(await page.textContent('#attach-menu'), /From this PC[\s\S]*From Mac/);
  await page.keyboard.press('Escape');
  assert.equal(await page.isHidden('#attach-menu'), true);
  await page.click('.mode-btn[data-page="chat"]');
});

test('the sidebar hides and comes back, and the way back is always on screen', async () => {
  await page.click('#side-toggle');
  assert.equal(await page.evaluate(() => document.body.classList.contains('side-off')), true);
  assert.equal(await page.isVisible('#side-toggle'), true);
  await page.keyboard.press('Control+\\');
  assert.equal(await page.evaluate(() => document.body.classList.contains('side-off')), false);
});

test('the desktop app falls back to this computer when the saved server address (a LAN address that changed) does not answer', async () => {
  const wrong = api.wsUrl.replace('127.0.0.1', '127.0.0.2'); // nothing listens there: refused at once
  assert.notEqual(wrong, api.wsUrl);
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(([url, token]) => { window.__TAURI_INTERNALS__ = { invoke: () => Promise.reject(new Error('stub')), transformCallback: () => 0 }; try { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); } catch { /* storage blocked */ } }, [wrong, api.uiToken]);
  await p.goto(`http://localhost:${VITE_PORT}`);
  try {
    await p.waitForSelector('#target-switch[data-link="on"]', { timeout: 20000 });
    await p.click('#model-chip');
    await p.waitForSelector('#model-server-list button');
  } finally { await p.close(); }
});

test('with no server at all the model chip says so and its menu explains it instead of staying empty', async () => {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(([token]) => { try { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url: 'ws://127.0.0.1:9', token })); } catch { /* storage blocked */ } }, [api.uiToken]);
  await p.goto(`http://localhost:${VITE_PORT}`);
  try {
    await p.waitForSelector('#model-chip[data-loaded="no"]');
    assert.equal((await p.textContent('#model-chip-label')).trim(), 'Server offline');
    await p.click('#model-chip');
    await p.waitForSelector('#model-server-list .menu-note');
    await waitFor(async () => /not reachable/.test(await p.textContent('#model-server-list')));
    assert.equal(await p.isVisible('#model-server-list .menu-note button'), true);
  } finally { await p.close(); }
});

test('no script errors on the page', () => { assert.deepEqual(errors.filter((e) => !/transformCallback/.test(e)), []); });

test('diagrams: a diagram still being written is a skeleton, and only the last diagram of a reply is drawn', async () => {
  const r = await page.evaluate(async () => {
    const m = await import('/src/core/markdown.js');
    const svg = (t) => `${'`'.repeat(3)}svg\n<svg viewBox="0 0 680 100"><text x="10" y="20" class="t">${t}</text></svg>\n${'`'.repeat(3)}`;
    const open = m.renderBlocks(`In words first.\n\n${'`'.repeat(3)}svg\n<svg viewBox="0 0 680 100"><rect`);
    const two = m.renderBlocks(`First.\n\n${svg('one')}\n\nActually, better:\n\n${svg('two')}\n\nDone.`).join('');
    return { skeleton: open.some((x) => x.includes('diagram-pending')), rawCode: open.some((x) => x.includes('<pre')), drawn: (two.match(/class="diagram"/g) ?? []).length, last: two.includes('>two<') && !two.includes('>one<') };
  });
  assert.deepEqual(r, { skeleton: true, rawCode: false, drawn: 1, last: true });
});
