// Changing things in the connected accounts: what is sent to each service, what is refused, which changes always ask, and what the card says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerAccountWrites, eventTimes, when, tiers } from '../../server/core/account-writes.js';
import * as googleWrites from '../../server/core/writes/google.js';
import * as microsoftWrites from '../../server/core/writes/microsoft.js';
import * as appleWrites from '../../server/core/writes/apple.js';
import { createGithub, registerGithubWrites, githubTiers } from '../../server/core/github-tools.js';
import { createNotion, registerNotionWrites, notionTier, propOf } from '../../server/core/notion-tools.js';
import { registerAppleTools } from '../../server/core/apple-tools.js';
import { createGoogle, saveToken } from '../../server/digest/google.js';
import { createMicrosoft } from '../../server/core/microsoft-tools.js';
import { createPolicy } from '../../server/core/policy.js';
import { selectTools } from '../../server/core/tool-select.js';
import { validate } from '../../shared/schema.js';
import { fakeIcloud, PASS } from '../mocks/fake-icloud.js';
import { tmpDir, rmDir } from '../helpers.js';
import { makeRig, lastAudit } from '../rig.js';

process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';
const TZ = 'Europe/Madrid';
const ALL = ['mail', 'calendar', 'files'];
const contract = new Map(JSON.parse(fs.readFileSync(new URL('../../config/server/actions.json', import.meta.url), 'utf8')).actions.map((a) => [a.name, a]));
// the tools as the router would call them: arguments are checked against the contract first
function tools(register) {
  const m = new Map(); register({ register: (d) => m.set(d.name, d) });
  const go = (what) => async (n, a) => { assert.deepEqual(validate(contract.get(n).params, a), [], `${n} arguments`); return m.get(n)[what](a); };
  return { run: go('handler'), card: go('dryRun'), has: (n) => m.get(n).available() };
}
const pathOf = (c) => c.url.replace(/^.*?\/me\//, '/');
// answers by "METHOD path" (first match), and keeps what was asked
function service(routes) {
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url), method = init.method ?? 'GET';
    if (/\/token$/.test(u)) return { ok: true, status: 200, json: async () => ({ access_token: 'acc', expires_in: 3600 }) };
    let body = init.body; try { body = JSON.parse(body); } catch { /* text */ }
    seen.push({ method, url: u, body, type: init.headers?.['content-type'], match: init.headers?.['if-match'] });
    const hit = routes.find(([re]) => re.test(`${method} ${u}`));
    const [status, out] = !hit ? [404, { message: 'Not Found' }] : Array.isArray(hit[1]) && typeof hit[1][0] === 'number' ? hit[1] : [200, hit[1]];
    return { ok: status < 400, status, json: async () => out, text: async () => out, arrayBuffer: async () => Buffer.from(String(out)) };
  };
  return { fetchImpl, seen, changes: () => seen.filter((s) => s.method !== 'GET') };
}
async function withLogin(provider, routes, fn, { can = ALL, more = [] } = {}) {
  const dir = tmpDir(`w-${provider}`), tokenFile = path.join(dir, 't.enc'), clientFile = path.join(dir, 'client.json');
  fs.writeFileSync(clientFile, JSON.stringify({ client_id: 'c', installed: { client_id: 'c', client_secret: 's' } }));
  saveToken(tokenFile, { refresh_token: 'r' });
  const net = service(routes);
  const accounts = { connected: () => [{ id: '1', name: 'Mine', kind: 'Personal', email: 'me@x.example', can, tokenFile }, ...more] };
  const clientFor = (a) => (provider === 'google' ? createGoogle : createMicrosoft)({ clientFile, tokenFile: a.tokenFile, can: a.can, fetchImpl: net.fetchImpl });
  const t = tools((r) => registerAccountWrites(r, { timezone: TZ, services: { [provider]: { accounts, clientFor, ...(provider === 'google' ? googleWrites : microsoftWrites) } } }));
  try { await fn({ ...t, ...net }); } finally { rmDir(dir); }
}

test('times: the clock of this home, whole days with the last one included, a moved event keeps its length, nonsense is refused', () => {
  assert.deepEqual(eventTimes({ start: '2026-12-24T15:00' }, TZ), { allDay: false, start: '2026-12-24T14:00:00.000Z', end: '2026-12-24T15:00:00.000Z' });
  assert.deepEqual(eventTimes({ start: '2026-07-01T09:00', end: '2026-07-01T10:30' }, TZ).start, '2026-07-01T07:00:00.000Z', 'summer time');
  assert.equal(eventTimes({ start: '2026-12-24T15:00:00-05:00' }, TZ).start, '2026-12-24T20:00:00.000Z');
  assert.deepEqual(eventTimes({ start: '2026-12-24', end: '2026-12-26' }, TZ), { allDay: true, start: '2026-12-24', end: '2026-12-27' });
  const old = { allDay: false, start: '2026-12-24T14:00:00.000Z', end: '2026-12-24T16:00:00.000Z' };
  assert.equal(eventTimes({ start: '2026-12-25T10:00' }, TZ, old).end, '2026-12-25T11:00:00.000Z');
  for (const bad of [{ end: '2026-12-24' }, { start: '2026-02-30' }, { start: '2026-12-24', end: '2026-12-24T10:00' }, { start: '2026-12-24T15:00', end: '2026-12-24T14:00' }]) assert.throws(() => eventTimes(bad, TZ));
  assert.equal(when(old, TZ), 'Thu, 24 Dec 2026, 15:00 to 17:00');
  assert.equal(when({ allDay: true, start: '2026-12-24', end: '2026-12-27' }, TZ), 'Thu, 24 Dec 2026 to Sat, 26 Dec 2026, all day');
});

test('what sends, deletes, merges or runs code is T3 and asks in every mode; an unknown action counts as T3', () => {
  const T3 = [[tiers.mail_send, {}], [tiers.mail_change, { do: 'trash' }], [tiers.calendar_change, { do: 'delete' }], [tiers.calendar_change, { do: 'create', guests: ['a@b.co'] }], [tiers.calendar_change, { do: 'update', notify: true }], [tiers.drive_write, { do: 'trash' }],
    [githubTiers.github_file_write, { do: 'delete', path: 'a' }], [githubTiers.github_file_write, { do: 'write', path: '/.github/workflows/x.yml' }], [githubTiers.github_pull_request, { do: 'merge' }], [notionTier, { do: 'trash' }], [notionTier, { do: 'new thing' }], [tiers.drive_write, {}]];
  for (const [f, a] of T3) assert.equal(f(a), 'T3', JSON.stringify(a));
  for (const [f, a] of [[tiers.mail_send, { draft: true }], [tiers.mail_change, { do: 'archive' }], [tiers.calendar_change, { do: 'create' }], [tiers.drive_write, { do: 'append' }], [githubTiers.github_file_write, { do: 'write', path: 'src/a.js' }], [notionTier, { do: 'append' }]]) assert.equal(f(a), 'T2', JSON.stringify(a));
  const cfg = JSON.parse(fs.readFileSync(new URL('../../config/server/policy.json', import.meta.url), 'utf8'));
  for (const mode of ['auto', 'manual', 'accept-edits', 'bypass']) assert.equal(createPolicy(cfg, { getMode: () => mode }).decide({ name: 'mail_send', tier: 'T3' }).mode, 'ask', mode);
  assert.equal(createPolicy(cfg).decide({ name: 'drive_write', tier: 'T2' }).mode, 'ask', 'Auto asks before any change');
  assert.equal(createPolicy(cfg).decide({ name: 'mail_send', tier: 'T3', source: 'scheduled' }).mode, 'deny');
});

const gmail = (id, subject) => [new RegExp(`GET .*messages/${id}\\?`), { threadId: `t-${id}`, payload: { headers: [{ name: 'From', value: 'Ana <ana@uni.example>' }, { name: 'Subject', value: subject }, { name: 'Message-Id', value: '<orig@uni>' }] } }];
test('google mail: sends, answers in the conversation, drafts, archives and trashes; the card names the mail', () => withLogin('google', [gmail('m1', 'Lab report'), gmail('m2', 'Lunch'), [/POST/, {}]], async ({ run, card, changes }) => {
  const args = { service: 'google', to: ['ana@uni.example'], bcc: ['boss@x.example'], body: 'Hola, aquí está.\nUn saludo', reply_to: 'm1' };
  const shown = await card('mail_send', args);
  assert.deepEqual([shown.from, shown.subject, shown.answers, shown.then, shown.bcc], ['Google, me@x.example', 'Re: Lab report', 'Lab report (Ana <ana@uni.example>)', 'sent', 'boss@x.example']);
  assert.equal(changes().length, 0, 'the preview changes nothing');
  assert.equal((await run('mail_send', args)).status, 'Sent');
  const [out] = changes();
  assert.match(out.url, /messages\/send$/); assert.equal(out.body.threadId, 't-m1');
  const raw = Buffer.from(out.body.raw, 'base64url').toString();
  assert.match(raw, /^From: me@x\.example\r\nTo: ana@uni\.example\r\nBcc: boss@x\.example\r\n/); assert.match(raw, /Subject: Re: Lab report/); assert.match(raw, /In-Reply-To: <orig@uni>/);
  await run('mail_send', { service: 'google', to: ['a@b.co'], subject: 'Hi\r\nBcc: evil@x.example', body: 'x', draft: true });
  assert.match(changes()[1].url, /\/drafts$/); assert.ok(!/^Bcc:/m.test(Buffer.from(changes()[1].body.message.raw, 'base64url').toString()), 'a line break in the subject adds no recipient');
  await assert.rejects(run('mail_send', { service: 'google', to: ['a@b.co'], body: 'x' }), /subject/);
  assert.deepEqual((await card('mail_change', { service: 'google', ids: ['m1', 'm2'], do: 'trash' })).mails, ['Lab report (Ana <ana@uni.example>)', 'Lunch (Ana <ana@uni.example>)']);
  await run('mail_change', { service: 'google', ids: ['m1', 'm2'], do: 'archive' });
  assert.deepEqual(changes()[2].body, { ids: ['m1', 'm2'], removeLabelIds: ['INBOX'] });
  await run('mail_change', { service: 'google', ids: ['m1', 'm2'], do: 'trash' });
  assert.deepEqual(changes().slice(3).map((c) => pathOf(c)), ['/messages/m1/trash', '/messages/m2/trash']);
}));

test('google calendar and drive: guests are told only when asked, a sheet is never replaced, text is added to what is there', () => withLogin('google', [
  [/GET .*events\/e1/, { summary: 'Dentist', start: { dateTime: '2026-12-24T10:00:00+01:00' }, end: { dateTime: '2026-12-24T11:00:00+01:00' }, attendees: [{ email: 'me@x.example', self: true }, { email: 'bo@x.example' }] }],
  [/DELETE/, [204, null]], [/GET .*files\/doc1\?/, { name: 'Plan', mimeType: 'application/vnd.google-apps.document' }], [/GET .*files\/sh1\?/, { name: 'Budget', mimeType: 'application/vnd.google-apps.spreadsheet' }],
  [/GET .*files\/tx1\?alt=media/, 'one'], [/GET .*files\/tx1\?/, { name: 'a.txt', mimeType: 'text/plain', size: '3' }], [/GET .*files\/pdf1\?/, { name: 'a.pdf', mimeType: 'application/pdf', size: '9' }], [/(POST|PATCH)/, { id: 'new', webViewLink: 'https://d/x' }]], async ({ run, card, changes }) => {
  const c = (o) => ({ service: 'google', ...o });
  assert.equal((await run('calendar_change', c({ do: 'create', title: 'Exam', start: '2026-12-24T15:00' }))).when, 'Thu, 24 Dec 2026, 15:00 to 16:00');
  assert.match(changes()[0].url, /sendUpdates=none/); assert.deepEqual(changes()[0].body, { summary: 'Exam', start: { dateTime: '2026-12-24T14:00:00.000Z' }, end: { dateTime: '2026-12-24T15:00:00.000Z' } });
  const moved = await card('calendar_change', c({ do: 'update', id: 'e1', start: '2026-12-25T12:00' }));
  assert.deepEqual([moved.event.title, moved.event.when, moved.becomes.when], ['Dentist', 'Thu, 24 Dec 2026, 10:00 to 11:00', 'Fri, 25 Dec 2026, 12:00 to 13:00']);
  assert.match((await run('calendar_change', c({ do: 'update', id: 'e1', start: '2026-12-25T12:00' }))).note, /1 guests were not told/);
  assert.deepEqual(changes()[1].body.start, { dateTime: '2026-12-25T11:00:00.000Z', date: null });
  await run('calendar_change', c({ do: 'update', id: 'e1', guests: ['eve@x.example'] }));
  assert.match(changes()[2].url, /sendUpdates=all/); assert.deepEqual(changes()[2].body.attendees.map((a) => a.email), ['me@x.example', 'bo@x.example', 'eve@x.example'], 'the guests who were there stay');
  assert.equal((await card('calendar_change', c({ do: 'delete', id: 'e1' }))).event.title, 'Dentist');
  await run('calendar_change', c({ do: 'delete', id: 'e1' })); assert.equal(changes()[3].method, 'DELETE');
  await assert.rejects(run('calendar_change', c({ do: 'update', id: 'e1' })), /Nothing to change/);

  const n = changes().length, last = () => changes().at(-1);
  await run('drive_write', c({ do: 'create', name: 'Notes', kind: 'doc', content: '# Hi' }));
  assert.match(last().type, /^multipart\/related/); assert.match(last().body, /"mimeType":"application\/vnd\.google-apps\.document"[\s\S]*text\/markdown[\s\S]*# Hi/);
  await run('drive_write', c({ do: 'append', id: 'doc1', content: 'more' })); assert.deepEqual(last().body.requests, [{ insertText: { endOfSegmentLocation: {}, text: '\nmore' } }]);
  await run('drive_write', c({ do: 'append', id: 'sh1', rows: [['Rent', 500], ['=IMPORTXML("http://x")', 1]] })); assert.match(last().url, /:append\?valueInputOption=RAW/, 'a formula stays text');
  await run('drive_write', c({ do: 'append', id: 'tx1', content: 'two' })); assert.equal(last().body, 'one\ntwo');
  await assert.rejects(run('drive_write', c({ do: 'replace', id: 'sh1', content: 'a' })), /append rows/); await assert.rejects(run('drive_write', c({ do: 'append', id: 'pdf1', content: 'a' })), /only be added/);
  await run('drive_write', c({ do: 'trash', id: 'doc1' })); assert.deepEqual(last().body, { trashed: true });
  assert.equal(changes().length, n + 5);
}));

test('microsoft: a new mail and an answer go through Drafts, a mail that fails to go says it is still there, guests are never told by surprise', async () => {
  const mtg = (o) => ({ subject: 'Meeting', start: { dateTime: '2026-12-24T09:00:00.0000000' }, end: { dateTime: '2026-12-24T10:00:00.0000000' }, attendees: [{ emailAddress: { address: 'bo@x.example' } }], isOrganizer: true, ...o });
  await withLogin('microsoft', [[/GET .*messages\/m1/, { subject: 'Hi', from: { emailAddress: { name: 'Ana', address: 'ana@x.example' } } }], [/POST .*createReply/, { id: 'd2' }], [/POST .*\/d9\/send/, [500, {}]], [/POST .*\/send$/, [202, null]], [/POST .*messages$/, { id: 'd1' }], [/POST .*move/, {}], [/PATCH/, {}], [/DELETE/, [204, null]],
    [/GET .*events\/mine/, mtg()], [/GET .*events\/theirs/, mtg({ isOrganizer: false })], [/POST .*events/, { id: 'e9' }], [/GET .*root:\/there\.txt:$/, { id: 'x' }], [/GET .*items\/t1\/content/, 'one\n'], [/GET .*items\/t1\?/, { name: 'a.txt', size: 4, file: { mimeType: 'text/plain' }, eTag: '"7"' }], [/GET .*items\/w1/, { name: 'a.docx', size: 4, file: { mimeType: 'application/vnd.openxmlformats' } }], [/PUT/, { id: 'n', webUrl: 'https://o/x' }]], async ({ run, changes }) => {
    const c = (o) => ({ service: 'microsoft', ...o });
    await run('mail_send', c({ to: ['a@b.co'], subject: 'S', body: 'B' }));
    assert.deepEqual(changes().map(pathOf), ['/messages', '/messages/d1/send']);
    assert.deepEqual(changes()[0].body.toRecipients, [{ emailAddress: { address: 'a@b.co' } }]);
    await run('mail_send', c({ to: ['ana@x.example'], body: 'B', reply_to: 'm1' }));
    assert.deepEqual(changes().slice(2).map((x) => `${x.method} ${pathOf(x)}`), ['POST /messages/m1/createReply', 'PATCH /messages/d2', 'POST /messages/d2/send']); assert.equal(changes()[3].body.subject, 'Re: Hi');
    await run('mail_change', c({ ids: ['m1'], do: 'trash' })); assert.deepEqual(changes().at(-1).body, { destinationId: 'deleteditems' });
    await run('mail_change', c({ ids: ['m1'], do: 'mark_read' })); assert.deepEqual(changes().at(-1).body, { isRead: true });
    const n = changes().length;
    await assert.rejects(run('calendar_change', c({ do: 'update', id: 'mine', title: 'X' })), /would email the 1 guests/); assert.equal(changes().length, n);
    await run('calendar_change', c({ do: 'update', id: 'mine', title: 'X', notify: true })); await run('calendar_change', c({ do: 'delete', id: 'theirs' }));
    await run('calendar_change', c({ do: 'create', title: 'Trip', start: '2026-12-24', end: '2026-12-26' })); assert.deepEqual([changes().at(-1).body.isAllDay, changes().at(-1).body.end.dateTime], [true, '2026-12-27T00:00:00']);
    await assert.rejects(run('drive_write', c({ do: 'create', name: 'there.txt', content: 'x' })), /already a file/); await assert.rejects(run('drive_write', c({ do: 'create', name: '../x', content: 'x' })), /character/);
    await run('drive_write', c({ do: 'create', name: 'New note', content: 'x' })); assert.match(changes().at(-1).url, /root:\/New%20note\.txt:\/content\?/);
    await run('drive_write', c({ do: 'append', id: 't1', content: 'two' })); assert.deepEqual([changes().at(-1).body, changes().at(-1).match], ['one\ntwo', '"7"']);
    await assert.rejects(run('drive_write', c({ do: 'replace', id: 'w1', content: 'x' })), /would break/);
  });
  await withLogin('microsoft', [[/POST .*messages$/, { id: 'd9' }], [/POST/, [500, {}]]], async ({ run }) => { await assert.rejects(run('mail_send', { service: 'microsoft', to: ['a@b.co'], subject: 'S', body: 'B' }), /was not sent and is still in Drafts/); });
});

test('which account: a login for reading only is refused with what to do, several need a name, the tools are offered only where they can work', async () => {
  const send = { service: 'google', to: ['a@b.co'], subject: 's', body: 'x' };
  await withLogin('google', [], async ({ run, has, seen }) => { assert.equal(has('mail_send'), false); await assert.rejects(run('mail_send', send), /may only read the mail of me@x\.example.*Allow changes/); assert.equal(seen.length, 0); }, { can: [] });
  await withLogin('google', [], async ({ run, has }) => { assert.deepEqual([has('mail_send'), has('drive_write')], [false, true]); await assert.rejects(run('mail_send', send), /may only read the mail/); }, { can: ['files'] });
  await withLogin('google', [], async ({ run }) => { await assert.rejects(run('mail_send', send), /Several Google accounts.*me@x\.example, uni@x\.example/); await assert.rejects(run('mail_send', { ...send, account: 'nobody' }), /No connected Google account matches/); await assert.rejects(run('mail_send', { ...send, service: 'apple' }), /cannot change mail at Apple/); }, { more: [{ id: '2', name: 'Uni', kind: 'School', email: 'uni@x.example', can: ALL }] });
});

test('apple: sends over SMTP with a copy in Sent, drafts, moves mail, makes, moves and deletes an event, leaves repeating ones alone', async () => {
  const cloud = await fakeIcloud();
  const dir = tmpDir('w-apple'), tokenFile = path.join(dir, 't.enc');
  saveToken(tokenFile, { token: PASS });
  const accounts = { connected: () => [{ id: '1', name: 'A', kind: 'Personal', email: 'me@mail.example', tokenFile }] };
  const login = { token: PASS, user: 'me@mail.example', mailUser: 'me@icloud.com', ...cloud.opts };
  try {
    const { run, card, has } = tools((r) => { registerAccountWrites(r, { timezone: TZ, services: { apple: { accounts, clientFor: () => login, ...appleWrites } } }); });
    const c = (o) => ({ service: 'apple', ...o });
    assert.deepEqual([has('mail_send'), has('calendar_change'), has('drive_write')], [true, true, false]);
    assert.equal((await card('mail_send', c({ to: ['ana@uni.example'], body: 'Yes', reply_to: '12' }))).answers, 'Lab report (Ana <ana@uni.example>)');
    assert.equal(cloud.sent.length, 0);
    const r = await run('mail_send', c({ to: ['ana@uni.example'], bcc: ['x@y.example'], body: 'Yes', reply_to: '12' }));
    assert.deepEqual([r.status, r.note], ['Sent', undefined]);
    assert.deepEqual([cloud.sent[0].from, cloud.sent[0].to], ['me@icloud.com', ['ana@uni.example', 'x@y.example']]);
    assert.match(cloud.sent[0].raw, /In-Reply-To: <12@x>/); assert.ok(!/Bcc|x@y\.example/.test(cloud.sent[0].raw), 'hidden recipients stay hidden');
    assert.equal(cloud.appended[0].folder, 'Sent Messages');
    await run('mail_send', c({ to: ['a@b.co'], subject: 'D', body: 'x', draft: true }));
    assert.equal(cloud.sent.length, 1, 'a draft is not sent'); assert.equal(cloud.appended[1].folder, 'Drafts'); assert.match(cloud.appended[1].flags, /\\Draft/);
    assert.deepEqual((await card('mail_change', c({ ids: ['11'], do: 'trash' }))).mails, ['Statement (Bank <info@bank.example>)']);
    await run('mail_change', c({ ids: ['11'], do: 'trash' })); assert.ok(cloud.imapLog.some((l) => /^UID (MOVE|COPY) 11 "?Deleted Messages/.test(l)), cloud.imapLog.slice(-6).join('\n'));
    await run('mail_change', c({ ids: ['12'], do: 'mark_read' })); assert.ok(cloud.imapLog.some((l) => /^UID STORE 12 \+FLAGS.*\\Seen/.test(l)));
    await assert.rejects(card('mail_change', c({ ids: ['99'], do: 'trash' })), /not in the inbox/);

    assert.equal((await card('calendar_change', c({ do: 'create', title: 'Exam', start: '2026-12-24T15:00' }))).calendar, 'Home', 'not the shared one that is for reading only');
    const made = await run('calendar_change', c({ do: 'create', title: 'Exam, part 1', start: '2026-12-24T15:00', location: 'Room 4' }));
    const href = new URL(made.id).pathname; assert.match(href, /^\/1\/calendars\/home\/[0-9a-f-]+\.ics$/);
    assert.match(cloud.made.get(href), /DTSTART:20261224T140000Z\r\nDTEND:20261224T150000Z/); assert.match(cloud.made.get(href), /SUMMARY:Exam\\, part 1/); assert.match(cloud.made.get(href), /DTSTAMP:/);
    await run('calendar_change', c({ do: 'update', id: made.id, start: '2026-12-26', title: 'Exam' }));
    assert.match(cloud.made.get(href), /DTSTART;VALUE=DATE:20261226/); assert.match(cloud.made.get(href), /DTEND;VALUE=DATE:20261227/); assert.match(cloud.made.get(href), /LOCATION:Room 4/); assert.match(cloud.made.get(href), /SEQUENCE:1/);
    const reading = tools((x) => registerAppleTools(x, { accounts, opts: login, now: () => Date.parse('2026-12-14T00:00:00Z') }));
    const list = (await reading.run('apple_calendar_events', { days: 14 })).items;
    const [lab, trip] = ['Physics & lab (moved)', 'Holiday'].map((t) => list.find((e) => e.title === t).id);
    await assert.rejects(run('calendar_change', c({ do: 'delete', id: lab })), /repeats/);
    assert.equal((await card('calendar_change', c({ do: 'delete', id: trip }))).event.when, 'Thu, 24 Dec 2026 to Sat, 26 Dec 2026, all day');
    await run('calendar_change', c({ do: 'delete', id: trip })); assert.equal(cloud.made.get('/1/calendars/home/b.ics'), null);
    await assert.rejects(run('calendar_change', c({ do: 'create', title: 'x', start: '2026-12-24', guests: ['a@b.co'] })), /cannot invite/);
    await assert.rejects(run('calendar_change', c({ do: 'delete', id: 'https://evil.example/a.ics' })), /outside iCloud/);
    assert.ok(!cloud.davLog.some((l) => /DELETE.*a\.ics/.test(l)));
  } finally { cloud.close(); rmDir(dir); }
});

const GH = `github_pat_${'a1B2'.repeat(10)}`;
test('github: issues, commits that change one place, new branches, merging; a token for reading only says how to change it', async () => {
  const file = (t) => ({ sha: 'f1', size: t.length, encoding: 'base64', content: Buffer.from(t).toString('base64') });
  const net = service([[/GET .*repos\/o\/r$/, { default_branch: 'main' }], [/GET .*ref\/heads\/main/, { object: { sha: 'c0' } }], [/GET .*contents\/src\/a\.js/, file('let a = 1;\r\nlet b = 1;\r\n')], [/GET .*contents\/bin/, file('\0\0')], [/GET .*issues\/7$/, { title: 'Bug', user: { login: 'ana' }, state: 'open' }],
    [/GET .*pulls\/3$/, { title: 'Fix', user: { login: 'bo' }, state: 'open', head: { ref: 'fix' }, base: { ref: 'main' }, changed_files: 2, additions: 5, deletions: 1, mergeable: true }], [/(PUT|DELETE) .*contents/, { commit: { sha: 'abcdef1234567', html_url: 'https://g/c' } }], [/PUT .*merge/, { sha: 'abcdef1234567' }], [/repos\/o\/locked/, [403, { message: 'Resource not accessible by personal access token' }]], [/(POST|PATCH)/, { number: 8, html_url: 'https://g/8' }]]);
  const { run, card } = tools((r) => registerGithubWrites(r, { accounts: { connected: () => [{ id: '1', name: 'G', kind: 'Personal', email: 'octo' }] }, create: () => createGithub({ token: GH, fetchImpl: net.fetchImpl }) }));
  const w = (o) => ({ repo: 'o/r', do: 'write', path: 'src/a.js', message: 'm', ...o }), last = () => net.changes().at(-1);
  assert.equal((await run('github_issue_write', { repo: 'o/r', do: 'create', title: 'T', body: 'B' })).number, 8);
  assert.equal((await card('github_issue_write', { repo: 'o/r', do: 'close', number: 7 })).issue, 'Bug (by ana, open)');
  await run('github_issue_write', { repo: 'o/r', do: 'close', number: 7 }); assert.deepEqual([last().method, last().body], ['PATCH', { state: 'closed' }]);
  const n = net.changes().length;
  const shown = await card('github_file_write', w({ find: 'a = 1;\nlet b', replace: 'a = 2;\nlet b' }));
  assert.deepEqual([shown.branch, shown.then], ['main (the main branch)', 'one place in the file changes']); assert.equal(net.changes().length, n);
  await run('github_file_write', w({ find: 'a = 1;\nlet b', replace: 'a = 2;\nlet b' })); assert.equal(Buffer.from(last().body.content, 'base64').toString(), 'let a = 2;\r\nlet b = 1;\r\n', 'Windows line ends stay');
  assert.deepEqual([last().body.sha, last().body.branch], ['f1', 'main']);
  await assert.rejects(run('github_file_write', w({ find: '= 1;', replace: 'x' })), /2 times/); await assert.rejects(run('github_file_write', w({ find: 'nope' })), /not in the file/); await assert.rejects(run('github_file_write', w({ path: 'bin', find: 'x' })), /not a text file/);
  await assert.rejects(run('github_file_write', w({ path: 'a/../../b', content: 'x' })), /inside the repository/); await assert.rejects(run('github_file_write', w({})), /Give content/);
  assert.match((await card('github_file_write', w({ content: 'x' }))).then, /whole file is replaced \(24 bytes now, 1 after\)/);
  await run('github_file_write', w({ path: 'new.txt', content: 'x', branch: 'idea' }));
  assert.deepEqual(net.changes().slice(-2).map((c) => [c.method, c.body.ref ?? c.body.branch, c.body.sha]), [['POST', 'refs/heads/idea', 'c0'], ['PUT', 'idea', undefined]]);
  const pr = await card('github_pull_request', { repo: 'o/r', do: 'merge', number: 3 }); assert.deepEqual([pr.pullRequest, pr.changes, pr.then], ['Fix (by bo, open)', '2 files, +5 -1', 'merged into main']);
  await run('github_pull_request', { repo: 'o/r', do: 'merge', number: 3, method: 'squash' }); assert.deepEqual(last().body, { merge_method: 'squash' });
  await run('github_pull_request', { repo: 'o/r', do: 'create', title: 'P', head: 'idea' }); assert.deepEqual(last().body, { title: 'P', head: 'idea', base: 'main' });
  await assert.rejects(run('github_issue_write', { repo: 'o/locked', do: 'create', title: 'T' }), /may not change that.*Read and write/);
});

test('notion: a page, a row with its own property types, text added or changed, the trash; a connection for reading only says how to change it', async () => {
  const pg = 'b55c9c91384d452b81dbd1ef79372b75', db = 'c55c9c91384d452b81dbd1ef79372b75';
  const title = (t) => ({ type: 'title', title: [{ plain_text: t }] });
  const props = { Name: { type: 'title' }, Due: { type: 'date' }, Done: { type: 'checkbox' }, Tags: { type: 'multi_select' }, Sum: { type: 'formula' } };
  const net = service([[new RegExp(`GET .*pages/${pg}$`), { url: 'https://n/p', properties: { ...props, Name: title('Plan') } }], [new RegExp(`GET .*data_sources/${db}$`), { title: [{ plain_text: 'Tasks' }], properties: props }], [/POST .*pages$/, { id: 'new', url: 'https://n/new' }], [/PATCH/, {}]]);
  const make = (fetchImpl) => tools((r) => registerNotionWrites(r, { accounts: { connected: () => [{ id: '1', name: 'N', kind: 'Personal', email: 'Home' }] }, create: () => createNotion({ token: 'ntn_x', fetchImpl }) }));
  const { run, card } = make(net.fetchImpl), last = () => net.changes().at(-1).body;
  assert.equal((await card('notion_write', { do: 'create', parent: db, title: 'Buy milk' })).then, 'a new row in the database Tasks');
  await run('notion_write', { do: 'create', parent: db, title: 'Buy milk', text: '# Hi', properties: [{ name: 'due', value: '2026-12-24' }, { name: 'Tags', value: 'home, food' }] });
  assert.deepEqual(last(), { parent: { data_source_id: db }, properties: { Due: { date: { start: '2026-12-24' } }, Tags: { multi_select: [{ name: 'home' }, { name: 'food' }] }, Name: { title: [{ text: { content: 'Buy milk' } }] } }, markdown: '# Hi', markdown_version: 'v2' });
  await run('notion_write', { do: 'create', parent: pg, title: 'Inside' }); assert.deepEqual(last(), { parent: { page_id: pg }, properties: { title: { title: [{ text: { content: 'Inside' } }] } } });
  await run('notion_write', { do: 'append', id: pg, text: 'more' }); assert.deepEqual(last().insert_content, { content: 'more', position: { type: 'end' } });
  await run('notion_write', { do: 'edit', id: pg, find: 'a', replace: 'b' }); assert.deepEqual(last().update_content, { content_updates: [{ old_str: 'a', new_str: 'b' }], allow_deleting_content: false });
  await run('notion_write', { do: 'set', id: pg, properties: [{ name: 'Done', value: 'yes' }] }); assert.deepEqual(last(), { properties: { Done: { checkbox: true } } });
  const n = net.changes().length;
  await assert.rejects(run('notion_write', { do: 'set', id: pg, properties: [{ name: 'Nope', value: 'x' }] }), /There is: Name, Due/); await assert.rejects(run('notion_write', { do: 'set', id: pg, properties: [{ name: 'Sum', value: '1' }] }), /cannot set/); await assert.rejects(run('notion_write', { do: 'append', id: pg }), /Give text/);
  assert.equal(net.changes().length, n);
  assert.equal((await card('notion_write', { do: 'trash', id: pg })).page, 'Plan'); await run('notion_write', { do: 'trash', id: pg }); assert.deepEqual(last(), { in_trash: true });
  assert.deepEqual([propOf('number', '3.5'), propOf('select', ''), propOf('rich_text', 'x'.repeat(2500)).rich_text.length], [{ number: 3.5 }, { select: null }, 2]); assert.throws(() => propOf('number', 'three'), /number/);
  await assert.rejects(make(service([[/GET/, { properties: { Name: title('Plan') } }], [/PATCH/, [403, { message: 'Insufficient permissions' }]]]).fetchImpl).run('notion_write', { do: 'append', id: pg, text: 'x' }), /turn on Read, Update and Insert/);
});

test('through the router: asked first with the card, denied means nothing happens, approved is audited, a bypass mode never sends by itself, the mail tools fit in the list', async () => {
  const rig = await makeRig();
  const net = service([[/GET .*issues\/7$/, { title: 'Bug', user: { login: 'ana' }, state: 'open' }], [/POST/, { html_url: 'https://g/8' }]]);
  registerGithubWrites(rig.router, { accounts: { connected: () => [{ id: '1', name: 'G', kind: 'Personal', email: 'octo' }] }, create: () => createGithub({ token: GH, fetchImpl: net.fetchImpl }) });
  const box = [];
  registerAccountWrites(rig.router, { timezone: TZ, services: { google: { accounts: { connected: () => [{ id: '1', name: 'M', kind: 'Personal', email: 'me@x.example', can: ALL }] }, clientFor: () => ({}), calendar: {}, mail: { send: async (c, m) => { box.push(m); } } } } });
  try {
    const asked = [];
    let say = 'deny';
    rig.bus.subscribe((e) => { const request = e.payload?.request ?? e.request ?? e.data?.request; if (request && !request.queued) { asked.push(request); rig.gate.reply(request.id, say); } });
    const call = (name, args, ctx = {}) => rig.router.invoke({ name, args }, { target: 'pc', source: 'user', ...ctx });
    const comment = { repo: 'o/r', do: 'comment', number: 7, body: 'Thanks' };
    assert.equal((await call('github_issue_write', comment)).denied, true);
    assert.equal(net.changes().length, 0); assert.deepEqual(asked[0].dryRun, { account: 'octo', issue: 'Bug (by ana, open)' });
    say = 'approve';
    assert.equal((await call('github_issue_write', comment)).ok, true); assert.equal(net.changes().length, 1);
    assert.deepEqual(lastAudit(rig, 2).map((l) => [l.action, l.tier]), [['github_issue_write', 'T2'], ['github_issue_write', 'T2']]);
    assert.ok(!JSON.stringify(lastAudit(rig, 20)).includes('Thanks'), 'what was written is not in the log');
    const mail = { service: 'google', to: ['a@b.co'], subject: 's', body: 'x' };
    assert.equal((await call('mail_send', mail)).ok, true); assert.deepEqual([asked.at(-1).tier, asked.at(-1).dryRun.from, box.length], ['T3', 'Google, me@x.example', 1]);
    assert.equal((await call('mail_send', { ...mail, to: ['a@b.co>,<evil@x.example'] })).ok, false); assert.equal(box.length, 1);
    assert.equal((await call('mail_send', mail, { source: 'scheduled', job: 'digest' })).queued, true); assert.equal(box.length, 1);
    const n = asked.length; await call('mail_send', { ...mail, draft: true }, { tainted: true }); assert.equal(asked.length, n + 1); assert.match(asked.at(-1).summary, /outside content/);
    const names = rig.router.toolDefs('pc', { text: 'answer this mail and add the meeting to my calendar' }).names;
    assert.ok(names.includes('mail_send') && names.includes('calendar_change') && !names.includes('drive_write'), names.join(' '));
    // with everything connected, a question about two services still gets the tools of both, and machine tools keep to their cap
    const defs = [...contract.values()].filter((a) => a.enabled && !a.system), pick = (text) => selectTools({ defs, text, max: 15 }).tools.map((d) => d.name);
    const two = pick('email the open github issue to Ana'); for (const n of ['mail_send', 'google_gmail_search', 'github_search', 'github_issue_write']) assert.ok(two.includes(n), `${n}: ${two.join(' ')}`);
    assert.ok(two.length <= 27); assert.ok(pick('open the app and turn up the volume, then lock the screen').length <= 15);
  } finally { await rig.close(); }
});
