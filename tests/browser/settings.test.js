// Settings: sections with a menu, plain rows with real switches, in both designs; Accounts with every state a login can be in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5190;
let vite; let browser;

before(async () => {
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
});
after(async () => { await browser?.close(); await vite?.close(); });

for (const [ui, file] of [['nodes', 'index.html'], ['classic', 'classic.html']]) {
  test(`${ui}: flat rows, fields end on one edge, a switch works with the keyboard`, async () => {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 }, reducedMotion: 'reduce' });
    await page.addInitScript((u) => localStorage.setItem('jarvis.ui', u), ui);
    await page.goto(`http://localhost:${VITE_PORT}/${file}`);
    await page.click('#sidebar [data-page="settings"]');
    await page.click('#set-nav [data-to="server"]');
    const g = await page.evaluate(() => {
      const card = getComputedStyle(document.querySelector('#set-server'));
      const right = (s) => Math.round(document.querySelector(s).getBoundingClientRect().right);
      return { card: [card.borderTopWidth, card.backgroundColor, card.paddingLeft], edges: ['#srv-url', '#srv-pair', '#srv-token', '#srv-save'].map(right) };
    });
    assert.deepEqual(g.card, ['0px', 'rgba(0, 0, 0, 0)', '0px']);
    assert.equal(new Set(g.edges).size, 1, `right edges ${g.edges}`);
    // the app's one toggle (base.css); no setting here is one any more, so a plain one stands in
    await page.evaluate(() => { const b = Object.assign(document.createElement('input'), { type: 'checkbox', ariaLabel: 'A switch' }); b.setAttribute('role', 'switch'); document.querySelector('#set-server').append(b); });
    const sw = page.getByRole('switch', { name: 'A switch' });
    const thumb = () => sw.evaluate((e) => getComputedStyle(e, '::after').transform);
    const box = await sw.boundingBox();
    assert.deepEqual([box.width, box.height], [40, 20]);
    assert.equal(await sw.isChecked(), false);
    const off = await thumb();
    await sw.focus();
    await page.keyboard.press('Space');
    assert.equal(await sw.isChecked(), true);
    assert.notEqual(await thumb(), off, 'the thumb moved');
    assert.equal(await sw.evaluate((e) => getComputedStyle(e).outlineStyle), 'solid', 'focus is visible');
    await page.close();
  });
}

for (const [ui, file] of [['nodes', 'index.html'], ['classic', 'classic.html']]) {
  test(`${ui}: one section at a time, the gear and Ctrl+, open and close Settings`, async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await page.addInitScript((u) => { localStorage.setItem('jarvis.ui', u); }, ui);
    await page.goto(`http://localhost:${VITE_PORT}/${file}`);
    const at = () => page.evaluate(() => document.body.dataset.page);
    const open = () => page.evaluate(() => [...document.querySelectorAll('#page-settings [data-section]')].filter((s) => s.checkVisibility()).map((s) => s.dataset.section));
    const gear = '#side-foot [data-page="settings"]';
    await page.click('.mode-btn[data-page="code"]');
    await page.click(gear);
    assert.equal(await at(), 'settings');
    assert.deepEqual(await open(), ['models']);
    await page.click(gear);
    assert.equal(await at(), 'code', 'back to where it was opened from');
    await page.keyboard.press('Control+,'); assert.equal(await at(), 'settings');
    await page.keyboard.press('Control+,'); assert.equal(await at(), 'code');
    await page.click(gear);
    for (const id of await page.locator('#set-nav [data-to]').evaluateAll((l) => l.map((b) => b.dataset.to))) {
      await page.click(`#set-nav [data-to="${id}"]`);
      assert.deepEqual(await open(), [id]);
      assert.equal(await page.getAttribute(`#set-nav [data-to="${id}"]`, 'aria-current'), 'true');
    }
    await page.focus('#set-nav [data-to="models"]');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    assert.notDeepEqual(await open(), ['models']);
    await page.click('#set-nav [data-to="appearance"]');
    assert.deepEqual(await open(), ['appearance']);
    await page.click('#theme-seg [data-theme="light"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    await page.reload(); await page.click(gear);
    assert.deepEqual(await open(), ['appearance'], 'the last section is remembered');
    await page.close();
  });
}

test('Accounts: what a login is worth is asked of the service, one that ended is connected again under the same id', async () => {
  const calls = [];
  const list = [{ id: '01', provider: 'google', kind: 'School', name: 'Uni', email: 'me@uni.example', status: 'connected' }];
  const google = { list: () => list, setup: () => ({ client: true, key: true }), verify: async () => { Object.assign(list[0], { status: 'expired', error: 'Google no longer accepts this login. Connect again.' }); }, start: async (b) => { calls.push(b); list[0].status = 'pending'; delete list[0].error; return { id: '01', url: 'about:blank' }; }, remove: async () => true };
  const microsoft = { list: () => [], setup: () => ({ client: false, key: true }), verify: async () => {}, start: async () => { throw new Error('not here'); } };
  const able = { id: '02', provider: 'google', kind: 'Personal', name: 'Home', email: 'me@home.example', status: 'connected', can: ['mail', 'calendar', 'files'] }, reader = { ...able, id: '03', name: 'Reader', can: undefined };
  const rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  const api = await startApi(rig, { accounts: google, msAccounts: microsoft });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.settings.section', 'accounts'); localStorage.setItem('jarvis.accounts', JSON.stringify([{ id: 'g', provider: 'github', name: 'Old name', kind: 'Work' }])); }, [api.wsUrl, api.uiToken]);
    await page.goto(`http://localhost:${VITE_PORT}/index.html`);
    await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
    await page.click('#side-foot [data-page="settings"]');
    const g = page.locator('.acct-item[aria-label="Google"]'), m = page.locator('.acct-item[aria-label="Microsoft"]');
    await waitFor(async () => /no longer accepts this login/.test(await g.textContent()));
    assert.equal(await g.locator('.acct-state').getAttribute('data-state'), 'error');
    assert.match(await m.textContent(), /Needs an app ID/);
    assert.equal(await m.locator('.acct-head .av-btn').isDisabled(), true, 'nothing to sign in with yet');
    await g.locator('.av-btn:has-text("Connect again")').click();
    await waitFor(async () => /Waiting for you to approve/.test(await g.textContent()));
    assert.deepEqual(calls, [{ again: '01' }]);
    assert.equal(await g.locator('.acct-row').count(), 1);
    // a login that may only read says so and can ask for more; one that may do everything has nothing left to ask
    list.push(able, reader); list[0].status = 'connected';
    const row = (n) => g.locator('.acct-row', { hasText: n });
    await waitFor(async () => /can read and change/.test(await row('me@home.example').first().textContent()));
    assert.equal(await g.locator('.av-btn[aria-label="Allow changes in Home"]').count(), 0);
    assert.match(await row('Reader').textContent(), /read only/);
    await g.locator('.av-btn[aria-label="Allow changes in Reader"]').click();
    await waitFor(async () => calls.length === 2);
    assert.deepEqual(calls[1], { again: '03', write: true });
    const later = page.locator('.acct-item.later');
    assert.equal(await later.locator('.acct-row').count(), 1, 'a name saved by an earlier version is still there');
    await later.locator('.av-btn:has-text("Remove")').click();
    assert.equal(await later.locator('.acct-row').count(), 0);
    await page.close();
  } finally { await api.close(); await rig.close(); }
});

test('Accounts: GitHub, Notion and Apple connect with a token; a wrong one says why and stays in the form, a good one leaves no trace in the page', async () => {
  const calls = [];
  const made = (id) => { const list = []; return { list: () => list, setup: () => ({ client: true, key: true }), verify: async () => {}, remove: async () => { list.length = 0; return true; },
    connect: async (b) => { calls.push({ id, ...b }); if (b.token === 'bad') throw Object.assign(new Error('GitHub does not accept this token.'), { status: 400 }); list.splice(0, 9, { id: '0123456789', provider: id, kind: b.kind ?? 'Personal', name: b.name || 'Personal', email: 'octo', status: 'connected' }); return { id: '0123456789' }; } }; };
  const tokenAccounts = { github: made('github'), notion: made('notion'), apple: made('apple') };
  const rig = await makeRig({ edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  const api = await startApi(rig, { tokenAccounts });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.settings.section', 'accounts'); window.open = (u) => { window.opened = u; return null; }; }, [api.wsUrl, api.uiToken]);
    await page.goto(`http://localhost:${VITE_PORT}/index.html`);
    await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
    await page.click('#side-foot [data-page="settings"]');
    const g = page.locator('.acct-item[aria-label="GitHub"]');
    await g.locator('.av-btn:has-text("Connect")').click();
    await g.locator('.av-btn:has-text("Open the form on GitHub")').click();
    assert.match(await page.evaluate(() => window.opened), /^https:\/\/github\.com\/settings\/personal-access-tokens\/new\?.*expires_in=365&contents=write&issues=write&pull_requests=write$/, 'the permissions are filled in, within the year GitHub allows');
    await g.locator('button[type="submit"]').click();
    assert.match(await g.locator('.acct-say').textContent(), /Paste the token first/);
    const field = g.locator('input[type="password"]');
    await g.locator('input[type="text"]').fill('Mine');
    await field.fill('bad'); await field.press('Enter');
    await waitFor(async () => /does not accept/.test(await g.locator('.acct-say').textContent()));
    assert.equal(await g.locator('input[type="text"]').inputValue(), 'Mine', 'what was typed is still there');
    await field.fill('good'); await field.press('Enter');
    await waitFor(async () => /Connected/.test(await g.textContent()));
    assert.equal(await g.locator('form').count(), 0);
    assert.ok(!(await page.content()).includes('good') && !JSON.stringify(await page.evaluate(() => ({ ...localStorage }))).includes('"good"'));
    assert.deepEqual(calls.map((c) => [c.id, c.token, c.name]), [['github', 'bad', 'Mine'], ['github', 'good', 'Mine']]);
    const a = page.locator('.acct-item[aria-label="Apple"]');
    await a.locator('.av-btn:has-text("Connect")').click();
    await a.locator('input[type="password"]').fill('abcd-efgh-ijkl-mnop');
    await a.locator('button[type="submit"]').click();
    assert.match(await a.locator('.acct-say').textContent(), /email address/);
    await a.locator('input[type="email"]').fill('me@example.com');
    await a.locator('button[type="submit"]').click();
    await waitFor(async () => /Connected/.test(await a.textContent()));
    assert.equal(calls.at(-1).user, 'me@example.com');
    await page.close();
  } finally { await api.close(); await rig.close(); }
});
