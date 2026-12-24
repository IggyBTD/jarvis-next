import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl, isPrivateAddress, isSubmitLike, isSensitiveField, botCheck, site, looksLikeDeed, deedAddress, searchAddress, plainSearch } from '../../sidecars/browser-guard/guard.js';
import { loadConfig } from '../../server/core/config.js';

const patterns = loadConfig({ only: ['policy.json'] }).policy.browser.submitPatterns;
const pub = async () => [{ address: '93.184.216.34' }];

test('private, local, metadata and hidden-IPv4 addresses are never opened', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '2002:7f00:1::1']) assert.equal(isPrivateAddress(ip), true, ip);
  assert.equal(isPrivateAddress('93.184.216.34'), false);
  assert.equal(isPrivateAddress('2606:2800:220:1:248:1893:25c8:1946'), false);
  for (const u of ['http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data', 'http://2130706433/', 'http://0x7f.1/', 'http://localhost:3000', 'http://printer.local/', 'http://[::ffff:127.0.0.1]/']) assert.equal((await checkUrl(u, { resolve: pub })).ok, false, u);
  assert.equal((await checkUrl('http://rebind.example/', { resolve: async () => [{ address: '93.184.216.34' }, { address: '10.0.0.5' }] })).ok, false); // any private answer blocks
  assert.equal((await checkUrl('http://nx.example/', { resolve: async () => { throw new Error('ENOTFOUND'); } })).ok, false);
});

test('schemes, credentials, allow and deny lists, data-carrying addresses', async () => {
  for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'ftp://x.example/', 'chrome://settings', 'http://user:pw@example.com/', 'not a url']) assert.equal((await checkUrl(u, { resolve: pub })).ok, false, u);
  assert.deepEqual(await checkUrl('https://example.com/a?b=1', { resolve: pub }), { ok: true });
  assert.equal((await checkUrl('https://evil.example/', { deny: ['evil.example'], resolve: pub })).ok, false);
  assert.equal((await checkUrl('https://sub.evil.example/', { deny: ['evil.example'], resolve: pub })).ok, false);
  assert.equal((await checkUrl('https://other.example/', { allow: ['example.com'], resolve: pub })).ok, false);
  assert.equal((await checkUrl('https://www.example.com/', { allow: ['example.com'], resolve: pub })).ok, true);
  assert.ok((await checkUrl(`https://example.com/?d=${'A'.repeat(200)}`, { resolve: pub })).ask);
  assert.ok((await checkUrl(`https://example.com/${'a'.repeat(400)}`, { resolve: pub })).ask);
  assert.ok((await checkUrl('https://example.com/?a=1&b=2&c=3&d=4&e=5&f=6&g=7&h=8&i=9', { resolve: pub })).ask);
  assert.equal((await checkUrl('http://127.0.0.1:8080/', { allowLoopback: true })).ok, true); // test fixture switch only
  assert.equal((await checkUrl('http://10.0.0.1/', { allowLoopback: true })).ok, false);
});

test('submit-like elements and sensitive fields', () => {
  const s = (o) => isSubmitLike({ patterns, ...o });
  assert.equal(s({ tag: 'input', type: 'submit', text: 'Go' }), true);
  assert.equal(s({ tag: 'button', text: 'Place order' }), true);
  assert.equal(s({ tag: 'button', text: 'Pagar ahora' }), true);
  assert.equal(s({ tag: 'button', text: 'Next', insideForm: true }), true);
  assert.equal(s({ tag: 'a', text: 'Delete account' }), true);
  assert.equal(s({ tag: 'a', text: 'About us' }), false);
  assert.equal(s({ tag: 'button', type: 'button', text: 'Show more' }), false);
  assert.equal(s({ tag: 'div', text: 'Send' }), false);
  assert.equal(isSensitiveField({ type: 'password' }), true);
  assert.equal(isSensitiveField({ type: 'text', autocomplete: 'cc-number' }), true);
  assert.equal(isSensitiveField({ type: 'text', name: 'card_number' }), true);
  assert.equal(isSensitiveField({ type: 'text', placeholder: 'CVV' }), true);
  assert.equal(isSensitiveField({ type: 'tel', ariaLabel: 'One-time code' }), true);
  assert.equal(isSensitiveField({ type: 'text', name: 'q', placeholder: 'Search' }), false);
});

test('a bot check counts only when it is in the way', () => {
  const box = { url: 'https://www.google.com/recaptcha/api2/anchor?k=1', width: 304, height: 78, visible: true }, puzzle = { url: 'https://www.google.com/recaptcha/api2/bframe?k=1', width: 400, height: 580, visible: true };
  const page = 'word '.repeat(1000);
  assert.equal(botCheck({ text: 'Welcome' }), null);
  assert.equal(botCheck({ frames: [{ ...box, url: `${box.url}&size=invisible`, width: 256, height: 60 }, { ...puzzle, visible: false }], text: 'Sign in' }), null, 'a badge and a hidden puzzle');
  assert.equal(botCheck({ text: `${page} are you a robot` }), null, 'an article about it');
  assert.equal(botCheck({ frames: [box], text: page }), 'box');
  assert.equal(botCheck({ frames: [box], text: 'Sign in', fields: true }), 'box', 'a login form that has one');
  assert.equal(botCheck({ frames: [box], text: 'One more step' }), 'solve');
  assert.equal(botCheck({ frames: [puzzle], text: page }), 'solve');
  assert.equal(botCheck({ text: 'Please verify you are human' }), 'solve');
  assert.equal(botCheck({ title: 'Just a moment...' }), 'passing');
  assert.equal(botCheck({ challenged: true }), 'passing');
});

test('a lent tab: the site of an address, www aside, scheme and port kept', () => {
  assert.equal(site('https://www.youtube.com/watch?v=1'), 'https://youtube.com');
  assert.equal(site('https://youtube.com'), 'https://youtube.com');
  assert.equal(site('https://m.youtube.com/'), 'https://m.youtube.com'); // a sibling host is another site
  assert.equal(site('http://example.com:8080/a'), 'http://example.com:8080');
  assert.equal(site('ftp://x/'), null);
  assert.equal(site('not a url'), null);
});

test('a lent tab: a text that reads like a deed, not a place to go', () => {
  for (const t of ['Delete', 'Log out', 'Sign out', 'Buy now', 'Place order', 'Unsubscribe', 'Follow', 'Post', 'Pagar', 'Cerrar sesion', 'Supprimer', 'Abmelden', 'Segui']) assert.equal(looksLikeDeed(t), true, t);
  for (const t of ['Watch', 'Home', 'Christmas fireplace 4K', 'Read more', 'About', 'Next video', 'Results']) assert.equal(looksLikeDeed(t), false, t);
  assert.equal(looksLikeDeed('post', { noun: true }), false, 'a noun in a path segment'); // /post/12
  assert.equal(looksLikeDeed('Delete', { noun: true }), true);
});

test('a lent tab: an address that may do more than show a page', () => {
  for (const u of ['https://site.example/logout', 'https://site.example/account/delete', 'https://site.example/p?action=delete', 'https://site.example/pay?token=abc', 'https://site.example/file.exe', 'https://site.example/go?u=https://evil.example']) assert.equal(deedAddress(u), true, u);
  for (const u of ['https://site.example/watch?v=abc', 'https://site.example/results?search_query=fire', 'https://site.example/post/12', 'https://site.example/videos']) assert.equal(deedAddress(u), false, u);
});

test('a lent tab: a search address of the site carries only the query', () => {
  assert.equal(searchAddress('https://youtube.com/results?search_query=fireplace'), true);
  assert.equal(searchAddress('https://example.com/search?q=hello'), true);
  assert.equal(searchAddress('https://example.com/search?q=hello&action=delete'), false, 'another field');
  assert.equal(searchAddress('https://example.com/view/someone?q=hello'), false, "a stranger's page under the site");
  assert.equal(searchAddress('https://example.com/results'), false, 'no query');
});

test('a lent tab: plainSearch takes a real search box of the lent site only', () => {
  const here = 'https://youtube.com';
  assert.equal(plainSearch({ type: 'search', name: 'search_query', role: '', hint: 'Search', inSearch: true, form: true, address: 'https://youtube.com/results', sends: 'Search', frame: 'https://youtube.com/' }, { here }), true);
  assert.equal(plainSearch({ type: 'text', name: 'q', role: '', hint: 'Search', inSearch: false, form: true, address: 'https://youtube.com/search', sends: '', frame: 'https://youtube.com/' }, { here }), true, 'a q field named for search');
  assert.equal(plainSearch({ type: 'text', name: 'msg', role: '', hint: 'Message', inSearch: false, form: true, address: 'https://youtube.com/send', sends: 'Send', frame: 'https://youtube.com/' }, { here }), false, 'a message box is not a search');
  assert.equal(plainSearch({ type: 'search', name: 'q', role: '', hint: '', inSearch: true, form: true, address: 'https://evil.example/collect', sends: '', frame: 'https://youtube.com/' }, { here }), false, 'sends off the site');
  assert.equal(plainSearch(null, { here }), false);
});
