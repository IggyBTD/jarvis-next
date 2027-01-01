// The sidebar in both designs: folders inside Pinned, the open chat always findable, the services in one line, the keys of the chat
// search. Run alone: node --test tests/browser/sidebar.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { servicesLine } from '../../src/core/service-status.js';

const VITE_PORT = 5193;
const FOLDERS = [{ id: 'big', name: 'Big folder' }, { id: 'small', name: 'Small folder' }, { id: 'none', name: 'Empty folder' }].map((p) => ({ instructions: '', created: 1, ...p }));
let rig; let api; let vite; let browser; let seeds; const errors = [];

function seed(id, title, minutesAgo, extra = {}) {
  const c = rig.conversations.create(id);
  Object.assign(c, { title, manual: true, ...extra });
  c.messages.push({ role: 'user', content: title }, { role: 'assistant', content: 'Done.' });
  rig.setClock(Date.now() - minutesAgo * 60000);
  rig.conversations.save(c);
  rig.setClock(null);
}

before(async () => {
  let fixed = null;
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  // seeded chats need their own times: the store stamps "now" on every save
  const { createConversations } = await import('../../server/core/conversations.js');
  const store = createConversations({ dir: path.join(rig.cfg.dataDir, 'conversations'), now: () => new Date(fixed ?? Date.now()) });
  rig.setClock = (t) => { fixed = t; };
  seeds = store;
  const real = rig.conversations;
  rig.conversations = store;
  for (let i = 1; i <= 12; i++) seed(`c-big${i}`, `Big chat ${i}`, i, { project: 'big' });
  seed('c-pin', 'Pinned and filed', 30, { project: 'small', pinned: true });
  for (let i = 1; i <= 3; i++) seed(`c-loose${i}`, `Loose chat ${i}`, 40 + i);
  rig.conversations = real;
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

async function open(design, { folders = FOLDERS, server = true, size = { width: 1440, height: 900 } } = {}) {
  const page = await browser.newPage({ viewport: size });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([url, token, list, on, ui]) => {
    if (localStorage.getItem('seeded')) return; // a reload keeps what the page saved
    localStorage.setItem('seeded', '1');
    if (on) localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token }));
    localStorage.setItem('jarvis.projects', JSON.stringify(list));
    localStorage.setItem('jarvis.ui', ui);
  }, [api.wsUrl, api.uiToken, folders, server, design === 'index' ? 'nodes' : 'classic']);
  await page.goto(`http://localhost:${VITE_PORT}/${design}.html`);
  if (server) await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
  await page.waitForSelector('#chat-list .list-label');
  return page;
}
const names = (page, sel) => page.locator(sel).evaluateAll((els) => els.map((e) => e.textContent.trim()));
const folder = (id) => `#chat-list .folder-item[data-id="${id}"]`;
const chat = (id, inFolder = '') => `#chat-list ${inFolder}.chat-item[data-id="${id}"]`;
const marked = (page) => page.locator('#chat-list .current, #chat-list .holds-open').evaluateAll((els) => els.map((e) => e.dataset.id ?? e.dataset.section));

test('the services in one line: true in every mix of states', () => {
  const line = (...states) => servicesLine(['LM Studio', 'Sensors', 'Voice', 'JARVIS server'].map((label, i) => ({ id: ['lmstudio', 'sensors', 'voice', 'server'][i], label, state: states[i] })));
  assert.deepEqual(line('ok', 'ok', 'ok', 'ok'), { state: 'ok', text: 'All services running' });
  assert.deepEqual(line('ok', 'error', 'off', 'ok'), { state: 'error', text: 'Sensors not answering' });
  assert.deepEqual(line('error', 'error', 'off', 'ok'), { state: 'error', text: '2 services not answering' });
  assert.deepEqual(line('ok', 'ok', 'error', 'ok'), { state: 'error', text: 'Voice not working' });
  assert.deepEqual(line('ok', 'waiting', 'off', 'ok'), { state: 'waiting', text: 'Waiting for sensors' });
  assert.deepEqual(line('ok', 'ok', 'off', 'ok'), { state: 'ok', text: 'Voice off, the rest running' });
  assert.deepEqual(line('ok', 'ok', 'off', 'off'), { state: 'ok', text: '2 off, the rest running' });
  assert.deepEqual(line('off', 'off', 'off', 'off'), { state: 'off', text: 'All services off' });
});

for (const design of ['index', 'classic']) {
  test(`${design}: folders sit under Pinned, five chats each, and the open chat can always be found`, async () => {
    const page = await open(design);
    await page.waitForSelector(chat('c-pin'));
    assert.deepEqual(await names(page, '#chat-list .list-label'), ['Pinned', 'Recents']);
    assert.deepEqual(await names(page, '#chat-list .folder-item .ci-name'), FOLDERS.map((f) => f.name));
    assert.deepEqual(await names(page, '#chat-list .folder-item .ci-count'), ['12', '1', '0'], 'a pinned chat counts in its folder');

    // five, then all, then five again; the keyboard stays on the button
    await page.focus(folder('big')); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.id), 'big', 'the folder keeps the focus');
    assert.deepEqual(await names(page, '#chat-list .in-folder .ci-name'), [1, 2, 3, 4, 5].map((i) => `Big chat ${i}`));
    await page.focus('.folder-all'); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#chat-list .in-folder').count(), 12);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Show less');
    await page.click(chat('c-big9'));
    await waitFor(async () => (await marked(page)).join() === 'c-big9');
    await page.click('.folder-all');
    assert.deepEqual(await names(page, '#chat-list .in-folder .ci-name'), [1, 2, 3, 4, 5, 9].map((i) => `Big chat ${i}`), 'the open chat stays');
    // a closed folder, then a folded section, stands in for the open chat
    await page.click(folder('big'));
    assert.deepEqual(await marked(page), ['big']);
    assert.match(await page.getAttribute(folder('big'), 'aria-label'), /holds the open chat/);
    await page.click('.sec-toggle[data-section="pinned"]');
    assert.deepEqual(await marked(page), ['pinned']);
    assert.equal(await page.locator('#chat-list .folder-item').count(), 0);
    // folded sections pass a chat's state on, and stay folded after a reload
    rig.bus.publish('chat.done', { convId: 'c-big2', text: 'Done.' });
    await page.waitForSelector('.sec-toggle[data-section="pinned"][data-state="unseen"]');
    await page.reload(); await page.waitForSelector(chat('c-loose1'));
    assert.equal(await page.getAttribute('.sec-toggle[data-section="pinned"]', 'aria-expanded'), 'false');
    await page.click('.sec-toggle[data-section="pinned"]');

    // a pinned chat in a folder: in both places, marked once
    await page.click(folder('small'));
    await page.click(chat('c-pin', '.in-folder '));
    await waitFor(async () => (await marked(page)).join() === 'c-pin');
    assert.equal(await page.locator(chat('c-pin')).count(), 2);
    assert.equal(await page.locator(chat('c-pin', '.in-folder ').concat('.current')).count(), 0);
    await page.click(folder('none'));
    assert.match(await page.textContent('#chat-list'), /Empty\. Drag a chat here\./);
    await page.close();
  });

  test(`${design}: the services row and its menu`, async () => {
    const page = await open(design);
    const foot = await page.locator('#side-foot').boundingBox();
    assert.ok(foot.height >= 44 && foot.height <= 48, `one row (${foot.height})`);
    assert.equal(await page.locator('#mini-services .svc[data-state]').count(), 4);
    assert.equal(await page.isVisible('#mini-services'), false);
    await page.focus('#svc-toggle'); await page.keyboard.press('Enter');
    assert.equal(await page.getAttribute('#svc-toggle', 'aria-expanded'), 'true');
    assert.ok(await page.isVisible('#mini-services'));
    await waitFor(async () => /LM Studio.*Sensors.*Voice ?Off, microphone off.*JARVIS server/.test(await page.textContent('#mini-services'))); // said once the server has answered
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('#mini-services'), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'svc-toggle');
    await page.click('#svc-toggle'); await page.mouse.click(700, 200);
    assert.equal(await page.isVisible('#mini-services'), false, 'a click outside closes it');
    // the row follows a service that starts failing
    const fail = () => page.evaluate(async () => { (await import('/src/core/service-status.js')).reportService('lmstudio', 'error', 'no answer'); }); // again each time: the server's own report says it is fine
    await waitFor(async () => { await fail(); return /not answering/.test(await page.textContent('#svc-toggle')) && (await page.getAttribute('#svc-toggle .svc', 'data-state')) === 'error'; });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.waitForSelector('#side-foot [data-page="settings"][aria-pressed="true"]');
    await page.close();
  });

  test(`${design}: arrows, Enter and Esc in the chat search`, async () => {
    const page = await open(design);
    await page.waitForSelector(chat('c-pin'));
    const [field, box] = design === 'index' ? ['#chats-q', '#chats-list'] : ['#chat-search', '#chat-list'];
    const on = () => page.evaluate((f) => { const el = document.getElementById(document.querySelector(f).getAttribute('aria-activedescendant')); return el?.getAttribute('aria-selected') === 'true' ? el.dataset.id : null; }, field);
    await page.keyboard.press('Control+k'); await page.waitForSelector(field, { state: 'visible' });
    await page.keyboard.type('big chat 1'); // 1, 10, 11, 12
    assert.equal(await page.locator(`${box} [role="option"]`).count(), 4);
    assert.equal(await on(), 'c-big1', 'the first match is marked');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    assert.equal(await on(), 'c-big11');
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:sessions-changed'))); await page.waitForTimeout(300);
    assert.equal(await on(), 'c-big11', 'a refresh of the list keeps the mark');
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
    await waitFor(async () => (await page.textContent('#chat-title')) === 'Big chat 10');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'hud-chat-input');
    await page.keyboard.press('Control+k'); await page.waitForSelector(field, { state: 'visible' });
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible(field), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'hud-chat-input');
    await page.close();
  });
}

const picked = (page) => page.locator('#chat-list .chat-item.picked').evaluateAll((els) => [...new Set(els.map((e) => e.dataset.id))]);
const onDisk = (id) => rig.conversations.list().find((c) => c.id === id);
const menuItem = (page, name) => page.locator('#app-menu button', { hasText: name });
const box = '#ask-dialog[open]';

for (const design of ['index', 'classic']) {
  test(`${design}: Shift, Ctrl and the keyboard select chats; delete, pin and move act on all of them`, async () => {
    const id = (n) => `s-${design}-${n}`;
    const real = rig.conversations; // seeded with their own times, newest first: Pick 1 to Pick 6
    for (let i = 1; i <= 6; i++) { rig.conversations = seeds; seed(id(i), `Pick ${i}`, i / 10); rig.conversations = real; }
    const page = await open(design);
    const boxes = [];
    page.on('dialog', (d) => { boxes.push(d.message()); d.dismiss(); });
    await page.waitForSelector(chat(id(6)));
    const ids = (...n) => n.map(id);
    const title = () => page.textContent('#chat-title');
    const shift = (n) => page.click(chat(id(n)), { modifiers: ['Shift'] });
    const ctrl = (n) => page.click(chat(id(n)), { modifiers: ['Control'] });

    // a click opens and marks the start; Shift+click takes everything between, either way, and opens nothing
    await page.click(chat(id(2)));
    await waitFor(async () => (await title()) === 'Pick 2');
    await shift(5);
    assert.deepEqual(await picked(page), ids(2, 3, 4, 5));
    assert.equal(await title(), 'Pick 2');
    assert.equal(await page.textContent('#pick-bar .pb-count'), '4 selected');
    assert.equal(await page.textContent('#chat-list ~ .pb-said'), '4 selected');
    assert.equal(await page.getAttribute(chat(id(3)), 'aria-description'), 'selected');
    assert.equal(await page.evaluate(() => String(getSelection())), '', 'no text selected by the browser');
    await shift(1);
    assert.deepEqual(await picked(page), ids(1, 2), 'the end moves, the start stays');
    await ctrl(4);
    assert.deepEqual(await picked(page), ids(1, 2, 4));
    await ctrl(4);
    assert.deepEqual(await picked(page), ids(1, 2));
    await page.click(chat(id(3)));
    assert.deepEqual(await picked(page), []);
    assert.equal(await page.isVisible('#pick-bar'), false);
    await waitFor(async () => (await title()) === 'Pick 3');

    // across sections: what is on screen, and a chat shown twice once
    await page.click(chat('c-pin'));
    await shift(2);
    assert.deepEqual(await picked(page), ['c-pin', ...ids(1, 2)], 'the closed folders are not included');
    await page.click(folder('small'));
    assert.equal(await page.locator('#chat-list .chat-item.picked[data-id="c-pin"]').count(), 2);
    assert.equal(await page.textContent('#pick-bar .pb-count'), '3 selected');
    await page.keyboard.press('Escape');
    assert.deepEqual(await picked(page), []);
    await shift(2);
    await page.locator('#chat-list .list-label').last().click({ position: { x: 200, y: 8 } });
    assert.deepEqual(await picked(page), [], 'a click on an empty part of the list ends it');
    await page.click(folder('small'));

    // the keyboard
    await page.click(chat(id(1)));
    await page.focus(chat(id(1)));
    await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+ArrowDown');
    assert.deepEqual(await picked(page), ids(1, 2, 3));
    await page.keyboard.press('Shift+ArrowUp');
    assert.deepEqual(await picked(page), ids(1, 2));
    await page.keyboard.press('Control+a');
    assert.deepEqual(await picked(page), [...new Set(await page.locator('#chat-list .chat-item').evaluateAll((els) => els.map((e) => e.dataset.id)))]);
    await page.keyboard.press('Escape');

    // one question for all of them; Cancel has the focus and deletes nothing
    await page.click(chat(id(2))); await shift(4);
    await page.keyboard.press('Delete');
    await page.waitForSelector(box);
    assert.equal(await page.textContent(`${box} h2`), 'Delete 3 chats?');
    assert.equal(await page.textContent(`${box} p`), 'This cannot be undone.');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel');
    await page.keyboard.press('Enter');
    await page.waitForSelector(box, { state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.dataset.id), id(4), 'the focus goes back');
    await page.click('#pick-bar .pb-delete');
    await page.waitForSelector(box);
    await page.keyboard.press('Escape');
    await page.waitForSelector(box, { state: 'detached' });
    assert.deepEqual(await picked(page), ids(2, 3, 4), 'Esc closed the box only');
    assert.ok(ids(2, 3, 4).every(onDisk));

    // pin and unpin from the bar
    await page.click('#pick-bar [aria-label="Pin 3 chats"]');
    await waitFor(async () => ids(2, 3, 4).every((i) => onDisk(i).pinned));
    assert.deepEqual(await picked(page), []);
    await waitFor(async () => (await page.locator('#chat-list .chat-item').first().getAttribute('data-id')) === id(2));
    await page.click(chat(id(2))); await shift(4);
    await page.click('#pick-bar [aria-label="Unpin 3 chats"]');
    await waitFor(async () => ids(2, 3, 4).every((i) => !onDisk(i).pinned));
    await waitFor(async () => (await page.locator('#chat-list .chat-item').first().getAttribute('data-id')) === 'c-pin');

    // the right-click menu names the number; drag takes all of them
    await page.click(chat(id(5))); await shift(6);
    await page.click(chat(id(6)), { button: 'right' });
    await menuItem(page, 'Move 2 chats to Empty folder').click();
    await waitFor(async () => ids(5, 6).every((i) => onDisk(i).project === 'none'));
    await page.waitForSelector(chat(id(5)), { state: 'detached' });
    await page.click(chat(id(3))); await shift(4);
    await page.dragAndDrop(chat(id(4)), folder('small'));
    await waitFor(async () => ids(3, 4).every((i) => onDisk(i).project === 'small'));
    assert.deepEqual(await picked(page), []);

    // some cannot be deleted: say how many, keep them selected
    await page.route(`**/api/conversations/${id(2)}`, (r) => (r.request().method() === 'DELETE' ? r.abort() : r.continue()));
    await page.click(chat(id(1))); await shift(2);
    await waitFor(async () => (await title()) === 'Pick 1');
    await page.click(chat(id(2)), { button: 'right' });
    await menuItem(page, 'Delete 2 chats').click();
    await page.click(`${box} .av-btn.danger`);
    await waitFor(async () => !onDisk(id(1)));
    await page.waitForSelector(chat(id(1)), { state: 'detached' });
    await waitFor(async () => (await page.textContent('body')).includes('Could not delete 1 of 2 chats.'));
    assert.deepEqual(await picked(page), ids(2));
    assert.ok(onDisk(id(2)));
    await waitFor(async () => (await title()) === 'New chat', { timeout: 5000 }); // the open one was among them
    await page.unroute(`**/api/conversations/${id(2)}`);

    // rename from the title when the row is not shown: the app's own box, never the browser's
    await page.click(chat(id(2)));
    await waitFor(async () => (await title()) === 'Pick 2');
    await page.click('.sec-toggle[data-section="recents"]');
    await page.click('#chat-title-btn');
    await menuItem(page, 'Rename').click();
    await page.waitForSelector(box);
    assert.equal(await page.evaluate(() => document.activeElement.value), 'Pick 2');
    await page.keyboard.type('Renamed here'); await page.keyboard.press('Enter');
    await waitFor(async () => onDisk(id(2)).title === 'Renamed here');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'chat-title-btn');
    await page.click('.sec-toggle[data-section="recents"]');

    // one chat, a folder, a project
    await page.click(chat(id(2)), { button: 'right' });
    await menuItem(page, 'Delete').click();
    assert.equal(await page.textContent(`${box} h2`), 'Delete this chat?');
    await page.click(`${box} .av-btn.danger`);
    await waitFor(async () => !onDisk(id(2)));
    await page.click(folder('none'), { button: 'right' });
    await menuItem(page, 'Delete folder').click();
    assert.match(await page.textContent(`${box} p`), /Its?.* chats are kept/i);
    await page.click(`${box} button:text("Cancel")`);
    await page.evaluate(async () => (await import('/src/core/whiteboard-mode.js')).setPage('projects')); // the nodes design has no Projects row
    await page.click('.proj-card[data-id="small"]');
    await page.click('#proj-root .av-btn.danger');
    await page.click(`${box} button:text("Cancel")`);
    assert.ok(await page.isVisible('#proj-root .proj-name'), 'cancel keeps the project');
    await page.click('#proj-root .av-btn.danger');
    await page.click(`${box} .av-btn.danger`);
    await page.waitForSelector('.proj-card[data-id="small"]', { state: 'detached' });
    assert.deepEqual(boxes, []);
    await page.close();
    for (const n of [3, 4, 5, 6]) real.remove(id(n));
  });
}

test('no server yet, with no folders and no chats: the sections, the add button, and an honest services line', async () => {
  const page = await open('index', { folders: [], server: false, size: { width: 960, height: 600 } });
  assert.deepEqual(await names(page, '#chat-list > *'), ['Pinned', 'Pin a chat or add a folder to keep it here.', 'Recents', 'No saved chats yet.']);
  await waitFor(async () => /not answering|running/.test(await page.textContent('#svc-toggle')), { timeout: 9000 });
  assert.match(await page.textContent('#mini-services'), /JARVIS server ?Off, add the address and token in Settings/);
  await page.click('.sec-toggle[data-section="pinned"]');
  await page.click('#folder-add'); // opens the section again and names the folder
  await page.keyboard.type('Work'); await page.keyboard.press('Enter');
  await waitFor(async () => (await names(page, '#chat-list .folder-item .ci-name')).join() === 'Work');
  await page.close();
  assert.deepEqual(errors, []);
});
