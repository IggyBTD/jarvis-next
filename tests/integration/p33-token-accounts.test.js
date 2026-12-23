// Apple, GitHub and Notion: connecting with a token, what is refused before it is sent anywhere, and the read-only tools against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTokenAccounts } from '../../server/accounts/token-accounts.js';
import { createGithub, checkGithub, tidyGithub, registerGithubTools } from '../../server/core/github-tools.js';
import { createNotion, checkNotion, tidyNotion, registerNotionTools } from '../../server/core/notion-tools.js';
import { checkApple, tidyApple, registerAppleTools, occurrences } from '../../server/core/apple-tools.js';
import { LOCAL } from '../../server/core/devices.js';
import { AuthError } from '../../server/digest/google.js';
import { fakeIcloud, PASS, calendars } from '../mocks/fake-icloud.js';
import { tmpDir, rmDir } from '../helpers.js';
import { makeRig, startApi } from '../rig.js';

process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';
const GH = `github_pat_${'a1B2'.repeat(10)}`, NT = `ntn_${'a1B2'.repeat(10)}`;
const store = (provider, check, tidy = (t) => t) => { const dir = tmpDir(provider); fs.mkdirSync(path.join(dir, 'tokens')); return { dir, acc: createTokenAccounts({ provider, dataDir: dir, check, tidy }) }; };
const tools = (register, o) => { const m = new Map(); register({ register: (d) => m.set(d.name, d) }, o); return (n, a = {}) => m.get(n).handler(a); };
const answer = (routes, seen = []) => async (url, init = {}) => {
  seen.push({ method: init.method ?? 'GET', url: String(url), auth: init.headers?.authorization, body: init.body && JSON.parse(init.body) });
  const hit = routes.find(([re]) => re.test(`${init.method ?? 'GET'} ${url}`));
  const [status, body] = hit ? (Array.isArray(hit[1]) && typeof hit[1][0] === 'number' ? hit[1] : [200, hit[1]]) : [404, { message: 'Not Found' }];
  return { ok: status < 400, status, json: async () => body };
};

test('what is not a read token is refused before anything is sent or stored', async () => {
  assert.throws(() => tidyGithub('ghp_abcdefghijklmnopqrstuvwxyz0123456789'), /classic token/);
  assert.throws(() => tidyGithub('hello'), /github_pat_/); assert.equal(tidyGithub(GH), GH);
  assert.throws(() => tidyNotion('x'), /ntn_/); assert.equal(tidyNotion(NT), NT);
  assert.throws(() => tidyApple('MyRealPassword1!'), /Never use your Apple Account password/);
  assert.equal(tidyApple('ABCD efgh ijkl mnop'), PASS);
  let asked = 0;
  const { dir, acc } = store('apple', async () => { asked += 1; return {}; }, tidyApple);
  try { await assert.rejects(acc.connect({ token: 'MyRealPassword1!' }), (e) => e.status === 400); assert.equal(asked, 0); assert.deepEqual(fs.readdirSync(dir), ['tokens']); } finally { rmDir(dir); }
});

test('an account: kept encrypted, checked, ended only on a clear no, renewed under the same id, removed', async () => {
  let say = async () => ({ email: 'octo' });
  const { dir, acc } = store('github', (x) => say(x), tidyGithub);
  try {
    say = async () => { throw new AuthError('wrong'); };
    await assert.rejects(acc.connect({ token: GH }), (e) => e.status === 400 && e.message === 'wrong');
    assert.deepEqual(acc.list(), [], 'nothing is kept of a token that does not work');
    say = async () => ({ email: 'octo' });
    const { id } = await acc.connect({ kind: 'Work', name: 'Job', token: ` ${GH} ` });
    assert.deepEqual([acc.list()[0].name, acc.list()[0].kind, acc.list()[0].email, acc.list()[0].status], ['Job', 'Work', 'octo', 'connected']);
    const onDisk = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('');
    assert.ok(!onDisk.includes(GH) && !JSON.stringify(acc.list()).includes(GH), 'the token is nowhere in the clear');
    say = async () => { throw new Error('offline'); }; await acc.verify(); assert.equal(acc.list()[0].status, 'connected');
    say = async () => { throw new AuthError('gone'); }; await acc.verify(); assert.deepEqual([acc.list()[0].status, acc.connected().length], ['expired', 0]);
    say = async () => ({ email: 'octo' }); assert.equal((await acc.connect({ again: id, token: GH })).id, id);
    assert.deepEqual(acc.list().map((a) => [a.id, a.name, a.status, a.error]), [[id, 'Job', 'connected', undefined]]);
    assert.equal(await acc.remove(id), true); assert.deepEqual(fs.readdirSync(path.join(dir, 'tokens')), []);
  } finally { rmDir(dir); }
});

test('github: search asks for issues and pull requests, reads an issue and a file, only ever with GET', async () => {
  const seen = [];
  const item = (n, extra) => ({ number: n, title: `t${n}`, state: 'open', user: { login: 'ana' }, updated_at: `2026-12-0${n}T00:00:00Z`, comments: 0, labels: [{ name: 'bug' }], repository_url: 'https://api.github.com/repos/o/r', ...extra });
  const fetchImpl = answer([[/\/user$/, { login: 'octo' }], [/user\/repos/, [{ full_name: 'o/r', description: 'Rocket', private: true, pushed_at: 'x' }, { full_name: 'o/z' }]],
    [/search\/issues.*pull-request/, { items: [item(2, { pull_request: {} })] }], [/search\/issues/, { items: [item(1)] }],
    [/issues\/7\/comments/, [{ user: { login: 'bo' }, body: 'hi' }]], [/issues\/7$/, item(7, { comments: 12, body: 'text' })],
    [/contents\/src\/a%20b\.js/, { path: 'src/a b.js', encoding: 'base64', size: 5, content: Buffer.from('hello').toString('base64') }], [/repos\/o\/secret/, [403, { message: 'Resource not accessible by personal access token' }]], [/contents\/$/, [{ name: 'src', type: 'dir' }, { name: 'README.md', type: 'file' }]]], seen);
  assert.deepEqual(await checkGithub({ token: GH }, { fetchImpl }), { email: 'octo' });
  const run = tools(registerGithubTools, { accounts: { connected: () => [{ id: '1', name: 'G', kind: 'Personal', email: 'octo' }] }, create: () => createGithub({ token: GH, fetchImpl }) });
  assert.deepEqual((await run('github_repos', { query: 'rocket' })).items.map((r) => r.repo), ['o/r']);
  assert.deepEqual((await run('github_search', { query: 'label:bug' })).items.map((i) => [i.number, i.type, i.repo]), [[2, 'pull request', 'o/r'], [1, 'issue', 'o/r']]);
  const one = await run('github_read_issue', { repo: 'o/r', number: 7 });
  assert.deepEqual([one.text, one.lastComments[0].by], ['text', 'bo']); assert.ok(seen.some((s) => /comments\?per_page=10&page=2$/.test(s.url)), 'the last comments, not the first');
  assert.equal((await run('github_read_file', { repo: 'o/r', path: '/src/a b.js' })).text, 'hello');
  assert.deepEqual((await run('github_read_file', { repo: 'o/r' })).entries, ['src/', 'README.md']);
  await assert.rejects(run('github_read_file', { repo: 'o/r', path: '../../user' }), /inside the repository/);
  await assert.rejects(run('github_read_file', { repo: 'o/secret' }), /may not read that/);
  assert.ok(seen.every((s) => s.method === 'GET' && s.auth === `Bearer ${GH}`));
  await assert.rejects(checkGithub({ token: GH }, { fetchImpl: answer([[/./, [401, {}]]]) }), AuthError);
});

test('notion: a page as text, a database as rows, a connection without pages says so', async () => {
  const id = 'b55c9c91384d452b81dbd1ef79372b75', db = 'c55c9c91384d452b81dbd1ef79372b75', seen = [];
  const title = (t) => ({ type: 'title', title: [{ plain_text: t }] });
  const fetchImpl = answer([[/users\/me/, { bot: { workspace_name: 'Home' } }], [/POST .*\/search/, { results: [{ object: 'page', id, properties: { N: title('Plan') } }, { object: 'data_source', id: db, title: [{ plain_text: 'Tasks' }] }] }],
    [new RegExp(`pages/${id}/markdown`), { markdown: '# Plan\nStep one' }], [new RegExp(`pages/${id}$`), { properties: { N: title('Plan'), Status: { type: 'status', status: { name: 'Doing' } }, Empty: { type: 'select', select: null } } }],
    [new RegExp(`data_sources/${db}$`), { title: [{ plain_text: 'Tasks' }] }], [new RegExp(`data_sources/${db}/query`), { results: [{ id: 'r', properties: { N: title('Buy milk'), Due: { type: 'date', date: { start: '2026-12-24', end: null } }, Done: { type: 'checkbox', checkbox: false } } }] }]], seen);
  assert.deepEqual(await checkNotion({ token: NT }, { fetchImpl }), { email: 'Home', note: undefined });
  assert.match((await checkNotion({ token: NT }, { fetchImpl: answer([[/users/, { name: 'JARVIS' }], [/search/, { results: [] }]]) })).note, /cannot see any page/);
  const run = tools(registerNotionTools, { accounts: { connected: () => [{ id: '1', name: 'N', kind: 'Personal', email: 'Home' }] }, create: () => createNotion({ token: NT, fetchImpl }) });
  assert.deepEqual((await run('notion_search', { query: 'plan' })).items.map((o) => [o.title, o.type]), [['Plan', 'page'], ['Tasks', 'database']]);
  const page = await run('notion_read', { id });
  assert.deepEqual([page.title, page.text, page.properties], ['Plan', '# Plan\nStep one', { Status: 'Doing' }]);
  assert.deepEqual((await run('notion_read', { id: db })).rows, [{ id: 'r', title: 'Buy milk', Due: '2026-12-24', Done: 'false' }]);
  assert.deepEqual([...new Set(seen.filter((s) => s.method === 'POST').map((s) => s.url.split('/').at(-1)))].sort(), ['query', 'search'], 'the only two POSTs are the two that read');
});

test('apple: connects with the account address, finds the iCloud address for Mail, reads mail without marking it and works out repeats', async () => {
  const cloud = await fakeIcloud();
  const { dir, acc } = store('apple', (x) => checkApple(x, cloud.opts), tidyApple);
  try {
    await assert.rejects(acc.connect({ token: 'aaaa-bbbb-cccc-dddd', user: 'me@mail.example' }), /does not accept/);
    await assert.rejects(acc.connect({ token: PASS, user: '' }), /email address/);
    await acc.connect({ kind: 'Personal', token: PASS, user: 'me@mail.example' });
    assert.deepEqual([acc.list()[0].email, acc.list()[0].status, acc.list()[0].note], ['me@mail.example', 'connected', undefined]);
    const run = tools(registerAppleTools, { accounts: acc, opts: cloud.opts, now: () => Date.parse('2026-12-14T00:00:00Z') });
    assert.deepEqual((await run('apple_mail_search')).items.map((m) => [m.id, m.from, m.subject, m.unread]), [['12', 'Ana <ana@uni.example>', 'Lab report', true], ['11', 'Bank <info@bank.example>', 'Statement', false]]);
    assert.deepEqual((await run('apple_mail_search', { query: 'statement' })).items.map((m) => m.id), ['11']);
    assert.deepEqual((await run('apple_mail_search', { unread: true })).items.map((m) => m.id), ['12']);
    assert.equal((await run('apple_mail_read', { id: '12' })).body, 'Can you send it?\nThanks');
    assert.equal((await run('apple_mail_read', { ids: ['11', '99'] })).items[1].error, 'not found');
    assert.ok(cloud.imapLog.some((l) => l.startsWith('EXAMINE')) && !cloud.imapLog.some((l) => /^(SELECT|UID STORE|STORE|UID COPY|UID MOVE|EXPUNGE|APPEND)/i.test(l)), 'read only');
    assert.ok(!cloud.imapLog.some((l) => /BODY\[/i.test(l) && !/PEEK/i.test(l)), 'reading does not mark as read');
    const ev = (await run('apple_calendar_events', { days: 14 })).items;
    assert.deepEqual(ev.map((e) => [e.title, e.start, e.allDay, e.calendar]), [['Physics & lab (moved)', '2026-12-22T14:00:00.000Z', false, 'Home'], ['Holiday', '2026-12-24', true, 'Home']], 'the 14th was cancelled, the 21st was moved');
    assert.ok(!cloud.davLog.some((l) => l.includes('todo') && l.startsWith('REPORT')), 'reminders are not a calendar');
  } finally { cloud.close(); rmDir(dir); }
});

test('apple: repeats keep their local hour over a clock change; an address outside iCloud never gets the password', async () => {
  const at = await occurrences(calendars.LAB, new Date('2026-10-19T00:00:00Z'), new Date('2026-11-03T00:00:00Z'));
  assert.deepEqual(at.map((e) => e.start), ['2026-10-19T07:00:00.000Z', '2026-10-26T08:00:00.000Z', '2026-11-02T08:00:00.000Z']);
  const asked = [];
  const fetchImpl = async (u) => { asked.push(String(u)); return { ok: true, status: 207, url: String(u), text: async () => '<r><current-user-principal><href>https://caldav.icloud.com.evil.example/1/</href></current-user-principal></r>' }; };
  await assert.rejects(checkApple({ token: PASS, user: 'me@mail.example' }, { fetchImpl, imap: { host: '127.0.0.1', port: 1, secure: false } }), /outside iCloud|could not be reached/);
  assert.deepEqual(asked, ['https://caldav.icloud.com/']);
});

test('through the server: offered only once connected, audited, untrusted; the token never comes back; a chat-only device may not connect', async () => {
  const rig = await makeRig();
  const github = createTokenAccounts({ provider: 'github', dataDir: rig.cfg.dataDir, check: async () => ({ email: 'octo' }), tidy: tidyGithub });
  registerGithubTools(rig.router, { accounts: github, create: () => createGithub({ token: GH, fetchImpl: answer([[/user\/repos/, [{ full_name: 'o/r' }]]]) }) });
  const api = await startApi(rig, { tokenAccounts: { github } });
  try {
    const offered = () => rig.router.toolDefs('pc', { text: 'what is new in my github repositories' }).names.includes('github_repos');
    assert.equal(offered(), false);
    const desk = api.devices.completePairing({ code: api.devices.startPairing({ by: LOCAL, kind: 'desktop' }).code, name: 'desk', ip: '127.0.0.1' }).token;
    const phone = api.devices.completePairing({ code: api.devices.startPairing({ by: LOCAL, kind: 'phone', scopes: ['chat', 'approve'] }).code, name: 'phone', ip: '127.0.0.1' }).token;
    const post = (auth) => fetch(`${api.url}/api/accounts/github/connect`, { method: 'POST', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'G', token: GH }) });
    assert.equal((await fetch(`${api.url}/api/accounts/github/connect`, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await post(phone)).status, 403, 'a device that may only chat and approve');
    assert.deepEqual(github.list(), []);
    const res = await post(desk); const text = await res.text();
    assert.equal(res.status, 200, text); assert.ok(!text.includes(GH));
    assert.equal(offered(), true);
    const out = await rig.router.invoke({ name: 'github_repos', args: {} }, { target: 'pc', source: 'user' });
    assert.match(out.content, /<untrusted[\s\S]*o\/r/);
    assert.equal((await rig.router.invoke({ name: 'github_read_file', args: { repo: '../..' } }, { target: 'pc', source: 'user' })).ok, false);
    const audit = fs.readdirSync(path.join(rig.cfg.dataDir, 'audit')).map((f) => fs.readFileSync(path.join(rig.cfg.dataDir, 'audit', f), 'utf8')).join('');
    assert.ok(audit.includes('github_repos') && !audit.includes(GH));
  } finally { await api.close(); await rig.close(); }
});
