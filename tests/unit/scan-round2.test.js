// Regression tests for the independent scan of 2026-12-28 (docs/scan/round2-independent.md). Each one failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, rmDir } from '../helpers.js';

const inDir = async (fn) => { const dir = tmpDir('scan2'); try { return await fn(dir); } finally { rmDir(dir); } };

test('a cut-off tool call gets a result even when an earlier call had the same id', () => inDir(async (dir) => {
  const { createConversations } = await import('../../server/core/conversations.js');
  const store = createConversations({ dir });
  const c = store.ensure('c-ids');
  store.addUser(c, { text: 'twice' });
  const call = { role: 'assistant', content: '', tool_calls: [{ id: 'call_inline_0', type: 'function', function: { name: 'uptime', arguments: '{}' } }] };
  store.append(c, { ...call });
  store.append(c, { role: 'tool', tool_call_id: 'call_inline_0', name: 'uptime', content: 'fine' });
  store.append(c, { ...call });
  store.finish(c, 'Stopped');
  assert.deepEqual(c.messages.map((m) => m.role), ['user', 'assistant', 'tool', 'assistant', 'tool']);
  assert.equal(c.messages.at(-1).content, 'Cancelled before it ran.');
}));

test('a call the server went down in is not said to have been cancelled: it may have run', () => inDir(async (dir) => {
  const { createConversations } = await import('../../server/core/conversations.js');
  const { resultState } = await import('../../shared/steps.js');
  const store = createConversations({ dir });
  const c = store.ensure('c-down');
  store.addUser(c, { text: 'send it' });
  c.writing = { text: '', target: 'pc' };
  store.append(c, { role: 'assistant', content: '', tool_calls: [{ id: 'm1', type: 'function', function: { name: 'mail_send', arguments: '{}' } }] });
  const said = createConversations({ dir }).get('c-down').messages.find((m) => m.role === 'tool').content; // the next start
  assert.match(said, /not known whether it ran/);
  assert.doesNotMatch(said, /Cancelled/);
  assert.equal(resultState(said), 'stopped');
}));

test('a daily job that failed all day is retried again on the next day', () => inDir(async (dir) => {
  const { createScheduler } = await import('../../server/core/scheduler.js');
  let t = Date.parse('2026-12-01T07:00:00Z');
  let runs = 0;
  const s = createScheduler({ schedules: { timezone: 'UTC', catchUpWindowMinutes: 240, jobs: { digest: { enabled: true, at: '07:00' } } }, dataDir: dir, now: () => t, run: async () => { runs += 1; throw new Error('no network'); } });
  const morning = async () => { runs = 0; for (let i = 0; i < 8; i++) { s.tick(); await new Promise((r) => setImmediate(r)); t += 6 * 60_000; } return runs; };
  assert.equal(await morning(), 3);
  t = Date.parse('2026-12-02T07:00:00Z');
  assert.equal(await morning(), 3);
}));

test('digest: only today and tomorrow, each under its own name', () => inDir(async (dir) => {
  const { createDigest } = await import('../../server/digest/pipeline.js');
  const events = [
    { start: '2026-12-26', end: '2026-12-31', allDay: true, summary: 'Trip' }, { start: '2026-12-28T10:00:00Z', summary: 'Dentist' }, { start: '2026-12-28T23:30:00Z', summary: 'Late call' },
    { start: '2026-12-29', end: '2026-12-30', allDay: true, summary: 'Holiday' }, { start: '2026-12-30', end: '2026-12-31', allDay: true, summary: 'Exam' }, { start: '2026-12-30T05:30:00Z', summary: 'Flight' },
  ];
  const d = await createDigest({ llm: null, queue: null, google: { calendar: async () => events }, cfg: { calendar: true }, dataDir: dir, bus: { publish() {} }, timezone: 'Europe/Madrid', now: () => Date.parse('2026-12-28T06:00:00Z') }).run({ manual: true });
  const rows = d.sections.calendar.markdown.split('\n').slice(2).map((l) => l.split('|').map((x) => x.trim())).map((c) => `${c[1]}: ${c[3]}`);
  assert.deepEqual(rows, ['Today: Trip', 'Today: Dentist', 'Tomorrow: Late call', 'Tomorrow: Holiday']);
}));

test('the prompt gets the facts of a computer that only answered later', async (t) => {
  const { createPromptBuilder } = await import('../../server/core/prompt-builder.js');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-28T10:00:00Z') });
  let up = false;
  let asked = 0;
  const b = createPromptBuilder({ prompts: { base: '{{hostname}}', 'target-pc': '' }, machines: { pc: { label: 'PC', os: 'win32', host: 'guess' } }, timezone: 'UTC', getInfo: async () => { asked += 1; if (!up) throw new Error('down'); return { hostname: 'real-name' }; } });
  assert.match(await b.build('pc'), /could not be reached/);
  await b.build('pc');
  assert.equal(asked, 1, 'not asked at every message');
  up = true;
  t.mock.timers.tick(11_000);
  await b.build('pc');
  await new Promise((r) => setImmediate(r));
  const text = await b.build('pc');
  assert.match(text, /real-name/);
  assert.doesNotMatch(text, /could not be reached/);
});

test('audit: half a line left by a full disk is repaired before the next entry, and noted', () => inDir(async (dir) => {
  const { createAuditLog } = await import('../../server/core/audit-log.js');
  const log = createAuditLog({ dir });
  await log.append({ action: 'one' });
  const real = fs.appendFileSync;
  let full = true;
  fs.appendFileSync = (f, text, ...more) => { if (!full) return real(f, text, ...more); full = false; real(f, String(text).slice(0, 40)); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
  try {
    await assert.rejects(log.append({ action: 'two' }), /no space/);
    await log.append({ action: 'three' });
  } finally { fs.appendFileSync = real; }
  assert.deepEqual(log.verify(), { ok: true, entries: 3, errors: [] });
  assert.deepEqual(log.tail().map((e) => e.action), ['one', 'repair', 'three']);
}));

test('audit: a last entry that lost only its line end stays an entry', () => inDir(async (dir) => {
  const { createAuditLog } = await import('../../server/core/audit-log.js');
  await createAuditLog({ dir }).append({ action: 'one' });
  const file = path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith('.jsonl')));
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').trimEnd());
  const log = createAuditLog({ dir });
  await log.append({ action: 'two' });
  assert.deepEqual(log.verify(), { ok: true, entries: 2, errors: [] });
}));

test('a damaged reminders file is set aside before the next reminder is saved', () => inDir(async (dir) => {
  const { createReminders } = await import('../../server/core/reminders.js');
  const file = path.join(dir, 'reminders.json');
  fs.writeFileSync(file, '[{"id":"r-1","text":"exam","at":9000000000000,"state":"pending"},');
  createReminders({ dataDir: dir, bus: { publish() {} }, clientCount: () => 0, timezone: 'UTC' }).add({ text: 'other', at: 9e12 });
  assert.match(fs.readFileSync(`${file}.damaged`, 'utf8'), /exam/);
  assert.match(fs.readFileSync(file, 'utf8'), /other/);
}));

test('connecting an account while the list is locked for a moment keeps the others; while it stays locked nothing is written', () => inDir(async (dir) => {
  process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';
  const { createTokenAccounts } = await import('../../server/accounts/token-accounts.js');
  const acc = createTokenAccounts({ provider: 'github', dataDir: dir, check: async () => ({ email: 'a@example.com' }), tidy: (t) => t });
  await acc.connect({ name: 'one', token: 't' });
  const file = path.join(dir, 'accounts-github.json');
  const real = fs.readFileSync;
  let locked = 0;
  fs.readFileSync = (f, ...more) => { if (f === file && locked-- > 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(f, ...more); };
  try {
    locked = 3;
    await acc.connect({ name: 'two', token: 't' });
    locked = 100;
    await assert.rejects(acc.connect({ name: 'three', token: 't' }), /busy/);
  } finally { fs.readFileSync = real; }
  assert.deepEqual(acc.list().map((a) => a.name), ['one', 'two']);
}));

test('outbox: full storage does not lose the message that is on its way', async () => {
  const { createOutbox } = await import('../../src/core/outbox.js');
  const kept = new Map();
  let full = false;
  const had = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem(k, v) { if (full) throw new Error('QuotaExceededError'); kept.set(k, v); }, removeItem: (k) => kept.delete(k) };
  try {
    const box = createOutbox('box');
    const a = box.hold({ text: 'short' });
    full = true;
    const b = box.hold({ text: 'a long one' });
    assert.equal(box.take(b)?.text, 'a long one');
    full = false;
    assert.equal(box.take(a)?.text, 'short');
    assert.equal(kept.size, 0);
    const c = box.hold({ text: 'after' });
    assert.match(kept.get('box'), /after/);
    box.take(c);
  } finally { globalThis.localStorage = had; }
});

test('memory: "tomorrow at 9.05" is tomorrow, not the 9th of May; real dates still count', async () => {
  const { resolveDay } = await import('../../server/memory/settle.js');
  const on = (w) => resolveDay(w, '2026-12-28T10:00:00Z', 'Europe/Madrid'); // a Monday
  for (const [w, day] of [['tomorrow at 9.05', '2026-12-29'], ['tomorrow at 5.30', '2026-12-29'], ['mañana a las 8.05', '2026-12-29'], ['demain à 8.05', '2026-12-29'], ['Friday 9.45', '2027-01-01'], ['tomorrow, 9.05 am', '2026-12-29'], ['at 9.05', null],
    ['on 14/1', '2027-01-14'], ['14.1', '2027-01-14'], ['the 14.01.2027', '2027-01-14'], ['10.12', '2026-12-10'], ['tomorrow, 31/2', null]]) assert.equal(on(w), day, w);
});

test('a background program that is not there is an error, not a success without a process', async () => {
  const { spawnTracked } = await import('../../agent/registry/common.js');
  const running = new Map();
  assert.throws(() => spawnTracked({ file: 'jarvis-no-such-program' }, running, 'dev:x'), /cannot start/);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(running.size, 0);
});

test('queue: finished jobs leave nothing on the signal, and aborting a waiting one still works', async () => {
  const { createQueue } = await import('../../server/core/llm-queue.js');
  const { getEventListeners } = await import('node:events');
  const q = createQueue();
  const ctl = new AbortController();
  for (let i = 0; i < 20; i++) await q.run('idle', async () => i, { signal: ctl.signal });
  await new Promise((r) => setImmediate(r));
  assert.equal(getEventListeners(ctl.signal, 'abort').length, 0);
  let free;
  const first = q.run('interactive', () => new Promise((r) => { free = r; }));
  const second = q.run('agent', async () => 'never', { signal: ctl.signal });
  ctl.abort(Object.assign(new Error('stop'), { name: 'AbortError' }));
  await assert.rejects(second, /stop/);
  free('done');
  assert.equal(await first, 'done');
});

test('chat lock: forgetting by a common word does not list memories in a locked window; by id it still works', async () => {
  const { makeRig, startApi, wsClient } = await import('../rig.js');
  const { createChatLock } = await import('../../server/core/chat-lock.js');
  const rig = await makeRig({ memory: true, announce: true });
  const lock = createChatLock({ dataDir: rig.cfg.dataDir, scryptN: 1024 });
  const api = await startApi(rig, { chatLock: lock });
  let c;
  try {
    const { store } = rig.mind;
    const one = store.put({ kind: 'fact', text: 'Plays the cello on Tuesdays', by: 'user' });
    store.put({ kind: 'fact', text: 'Hides the spare key from Marta', by: 'user' });
    lock.setByOwner('4711');
    c = wsClient(api.wsUrl, { protocols: ['jarvis.v1', `bearer.${api.uiToken}`, `win.${'z'.repeat(32)}`] });
    await c.opened;
    c.send({ type: 'hello', clientId: 't' });
    await c.next((m) => m.type === 'state');
    const forget = async (id, note) => { c.send({ type: 'action.invoke', id, name: 'forget', args: { note } }); return c.next((m) => m.type === 'action.result' && m.id === id); };
    const many = await forget('f1', 'the');
    assert.equal(many.ok, false);
    assert.doesNotMatch(JSON.stringify(many), /cello|Marta/);
    const word = await forget('f2', 'spare');
    assert.equal(word.ok, true);
    assert.doesNotMatch(JSON.stringify(word), /Marta/);
    assert.equal((await forget('f3', one.id)).ok, true);
    assert.equal(store.items().length, 0);
    lock.setByOwner(null);
    store.put({ kind: 'fact', text: 'Likes the sea', by: 'user' });
    store.put({ kind: 'fact', text: 'Likes the hills', by: 'user' });
    assert.match(JSON.stringify(await forget('f4', 'the')), /sea/, 'open: listed as before');
  } finally { await c?.close(); await api.close(); await rig.close(); }
});

test('accounts: the browser loading the sign-in answer twice does not end the login that worked', () => inDir(async (dir) => {
  process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';
  const { createGoogleAccounts } = await import('../../server/accounts/google-accounts.js');
  const { createMicrosoftAccounts } = await import('../../server/accounts/microsoft-accounts.js');
  const clientFile = path.join(dir, 'client.json');
  fs.writeFileSync(clientFile, JSON.stringify({ client_id: 'cid', installed: { client_id: 'cid', client_secret: 'sec' } }));
  for (const create of [createGoogleAccounts, createMicrosoftAccounts]) {
    let codes = 0;
    const fetchImpl = async (url) => {
      const json = !/token/.test(String(url)) ? { emailAddress: 'me@example.com', mail: 'me@example.com' } : ++codes === 1 ? { access_token: 'a', refresh_token: 'r' } : { error: 'invalid_grant' };
      await new Promise((r) => setTimeout(r, codes > 1 ? 40 : 10));
      return { ok: !json.error, json: async () => json };
    };
    const acc = create({ dataDir: dir, clientFile, fetchImpl, endpoints: { token: 'http://x/token', profile: 'http://x/profile' }, loginBase: () => 'http://x/token' });
    const q = new URL((await acc.start({ name: 'Me' })).url).searchParams;
    const answer = `${q.get('redirect_uri')}/?state=${q.get('state')}&code=c`;
    await Promise.all([acc.complete(answer), acc.complete(answer)]);
    assert.equal(acc.list()[0].status, 'connected');
    assert.equal(codes, 1);
  }
}));

test('server link: a new digest replaces the date of the last one', async () => {
  const put = (k, v) => { if (!(k in globalThis)) globalThis[k] = v; };
  const store = new Map([['jarvis.server', JSON.stringify({ enabled: true, url: 'ws://127.0.0.1:1', token: 't'.repeat(20) })]]);
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), socket = globalThis.WebSocket;
  let ws;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } });
  globalThis.WebSocket = class { constructor() { this.readyState = 0; ws = this; } send() {} close() {} };
  const el = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator] : el()), set: () => true, apply: () => el() });
  put('window', globalThis);
  put('document', { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, dispatchEvent() {}, createElement: el, body: el(), documentElement: el() });
  put('addEventListener', () => {});
  put('matchMedia', () => ({ matches: false, addEventListener() {} }));
  put('location', { href: 'http://localhost/', protocol: 'http:', host: 'localhost', hostname: 'localhost', port: '', search: '', hash: '' });
  put('CustomEvent', class { constructor(type, init) { this.type = type; this.detail = init?.detail; } });
  try {
    const link = await import('../../src/core/server-link.js');
    const say = (m) => ws.onmessage({ data: JSON.stringify(m) });
    say({ type: 'state', target: 'pc', machines: {}, digest: { date: '2026-12-27', authError: false }, conversation: null });
    say({ type: 'digest.ready', date: '2026-12-28' });
    assert.equal(link.state.digest.date, '2026-12-28');
    link.disconnect();
  } finally { if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage; globalThis.WebSocket = socket; }
});

test('files tab: a project that is the top of a drive opens its own folders', () => inDir(async (dir) => {
  const { createProjectFiles } = await import('../../server/core/project-files.js');
  const files = createProjectFiles({ dataDir: path.join(dir, 'data') });
  fs.writeFileSync(path.join(dir, 'note.txt'), 'hello');
  const top = path.parse(fs.realpathSync.native(dir)).root;
  const rel = path.relative(top, fs.realpathSync.native(dir));
  assert.deepEqual(files.list(top, rel).entries.map((e) => e.name), ['note.txt']);
  assert.equal(files.read(top, path.join(rel, 'note.txt')).text, 'hello');
  assert.throws(() => files.read(dir, path.join('..', path.basename(dir), 'note.txt')), /not a path/);
}));

test('chat lock: an unlocked window in use stays unlocked however many others come and go', () => inDir(async (dir) => {
  const { createChatLock } = await import('../../server/core/chat-lock.js');
  const lock = createChatLock({ dataDir: dir, scryptN: 1024 });
  lock.setByOwner('4711');
  const key = 'a'.repeat(32);
  assert.equal(lock.unlock(lock.who(null, key), '4711').ok, true);
  for (let i = 0; i < 600; i++) { lock.who(null, `w${i}`); lock.who(null, key); }
  assert.equal(lock.locked(lock.who(null, key)), false);
}));

test('day facts: a read that failed for every calendar is tried again after a minute', async () => {
  const { createDayFacts } = await import('../../server/core/day-facts.js');
  let t = Date.parse('2026-12-28T10:00:00Z');
  let up = false;
  let reads = 0;
  const facts = createDayFacts({ timeZone: 'UTC', now: () => t, readers: () => [{ id: 'a', read: async () => { reads += 1; if (!up) throw new Error('no network'); return []; } }] });
  assert.equal(await facts(), null);
  assert.equal(await facts(), null);
  assert.equal(reads, 1, 'not at every asking');
  up = true;
  t += 61_000;
  assert.equal((await facts())?.busy, 0);
  t += 61_000;
  await facts();
  assert.equal(reads, 2, 'what was read is kept as before');
});

test('outlook: an all-day event told as 23:00 UTC of the evening before is on its own day', async () => {
  const { calendar } = await import('../../server/core/writes/microsoft.js');
  const got = (start, end) => calendar.get({ api: async () => ({ subject: 'Exam', isAllDay: true, start: { dateTime: start }, end: { dateTime: end } }) }, 'x');
  for (const [s, e] of [['2027-02-09T23:00:00.0000000', '2027-02-10T23:00:00.0000000'], ['2027-02-10T00:00:00.0000000', '2027-02-11T00:00:00.0000000'], ['2027-02-10T05:00:00.0000000', '2027-02-11T05:00:00.0000000']]) {
    const ev = await got(s, e);
    assert.deepEqual([ev.start, ev.end], ['2027-02-10', '2027-02-11'], s);
  }
});

test('claude code: a letter cut in two by the stream arrives whole, and a closed input is no uncaught error', async () => {
  const { createClaudeManager } = await import('../../agent/sidecars/claude-manager.js');
  const { EventEmitter } = await import('node:events');
  const { Readable } = await import('node:stream');
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { end() {} }), kill() {} });
  const m = createClaudeManager({ workspaceDir: '/tmp', policy: { opencode: {} }, spawnFn: () => child, command: 'claude' });
  const seen = [];
  m.events.on('event', (e) => seen.push(e));
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ runId: 'r1', prompt: 'x', mode: 'auto' }))]), { method: 'POST' });
  await m.proxy(req, { writeHead() {}, end() {} }, '/run');
  const line = Buffer.from(`${JSON.stringify({ type: 'result', result: 'mañana' })}\n`);
  const cut = line.indexOf(0xc3) + 1;
  child.stdout.emit('data', line.subarray(0, cut));
  child.stdout.emit('data', line.subarray(cut));
  assert.equal(seen.find((e) => e.type === 'claude.done').result, 'mañana');
  child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
});

test('projects: what was changed while the server was away, or just before its list came in, survives', async () => {
  const socket = globalThis.WebSocket, had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), fetched = globalThis.fetch;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });
  let ws;
  globalThis.WebSocket = class { constructor() { this.readyState = 0; ws = this; } send() {} close() {} };
  let remote = [{ id: 'p-a', name: 'A', instructions: '', created: 1 }, { id: 'p-b', name: 'B', instructions: '', created: 1 }];
  let up = true;
  globalThis.fetch = async (url, init = {}) => {
    if (!up) throw new Error('offline');
    if (init.method === 'PUT') remote = JSON.parse(init.body).projects;
    return { ok: true, status: 200, json: async () => ({ projects: remote }) };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const link = await import('../../src/core/server-link.js'); // set up by the test above: server mode is on
    link.connect();
    const p = await import('../../src/core/projects.js');
    const changed = async () => { ws.onmessage({ data: JSON.stringify({ type: 'projects.changed' }) }); await wait(20); };
    await changed();
    assert.deepEqual(p.listProjects().map((x) => x.id), ['p-a', 'p-b']);
    up = false;
    const made = p.createProject('Made offline');
    p.updateProject('p-a', { instructions: 'new words' });
    p.deleteProject('p-b');
    await wait(350); // the push fails
    up = true;
    remote = [...remote, { id: 'p-c', name: 'From the phone', instructions: '', created: 2 }];
    await changed();
    assert.deepEqual(p.listProjects().map((x) => x.id), ['p-a', 'p-c', made.id]);
    assert.equal(p.getProjectById('p-a').instructions, 'new words');
    await wait(20);
    assert.deepEqual(remote.map((x) => x.id), ['p-a', 'p-c', made.id], 'and the server has it all');
    remote = remote.filter((x) => x.id !== 'p-a');
    await changed();
    assert.deepEqual(p.listProjects().map((x) => x.id), ['p-c', made.id], 'once sent, the server\'s list wins again');
    link.disconnect();
  } finally { globalThis.WebSocket = socket; globalThis.fetch = fetched; if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage; }
});

test('opencode: start waits until the event stream is open', async () => {
  const { createOpencodeManager } = await import('../../agent/sidecars/opencode-manager.js');
  const { EventEmitter } = await import('node:events');
  const http = await import('node:http');
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(req.url === '/doc' ? '{"paths":{}}' : '{}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = tmpDir('oc');
  let open = false;
  const child = Object.assign(new EventEmitter(), { pid: 1, exitCode: null, stdout: new EventEmitter(), stderr: new EventEmitter(), kill() { child.exitCode = 0; child.emit('exit', 0); } });
  const m = createOpencodeManager({ workspaceDir: dir, serverUrl: 'http://127.0.0.1:1', modelToken: 'm', version: '1.19.1', command: 'x', port: server.address().port, runProgram: async () => ({ code: 0, stdout: '1.19.1', stderr: '' }), spawnFn: () => child,
    fetchImpl: async (_u, { signal }) => { await new Promise((r) => setTimeout(r, 120)); open = true; return { body: (async function* () { await new Promise((r) => signal.addEventListener('abort', r)); }()) }; } });
  try {
    assert.equal(await m.start(), true);
    assert.equal(open, true);
  } finally { await m.stop(); server.close(); server.closeAllConnections(); rmDir(dir); }
});
