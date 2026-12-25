// The lock on the saved chats (server/core/chat-lock.js, docs/decisions.md C-06): every route that could give a chat away, wrong tries,
// a restart, two windows, and no PIN set. The PIN here is invented.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeRig, startApi, wsClient } from '../rig.js';
import { request, tmpDir, rmDir, waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { createChatLock, IDLE_MS } from '../../server/core/chat-lock.js';
import { createVoice } from '../../server/voice/session.js';
import { createVad } from '../../server/voice/engines.js';
import { frame, MIC } from '../../shared/voice-frames.js';
import { loadConfig } from '../../server/core/config.js';

const PIN = '4711';
const SECRET = 'zebra holiday'; // words only the old chat holds
const KEY = (c) => c.repeat(32);
let rig; let api; let time = 1_800_000_000_000;

before(async () => {
  rig = await makeRig({ memory: true, announce: true });
  const c = rig.conversations.create('c-old');
  rig.conversations.addUser(c, { text: `Plan the ${SECRET}` });
  rig.conversations.append(c, { role: 'assistant', content: `The ${SECRET} is planned.` });
  api = await startApi(rig, { chatLock: createChatLock({ dataDir: rig.cfg.dataDir, scryptN: 1024, now: () => time }) });
});
after(async () => { await api?.close(); await rig?.close(); });

const call = (p, { win = KEY('a'), method = 'GET', body } = {}) => request(`${api.url}/api${p}`, {
  method, headers: { authorization: `Bearer ${api.uiToken}`, 'x-jarvis-window': win, ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(JSON.stringify(body)) } : {}) }, body: body ? JSON.stringify(body) : null,
});
const post = (p, body, win) => call(p, { method: 'POST', body, win });
const socket = async (win, convId) => {
  const c = wsClient(api.wsUrl, { protocols: ['jarvis.v1', `bearer.${api.uiToken}`, `win.${win}`] });
  assert.equal(await c.opened, true);
  c.send({ type: 'hello', clientId: 't', ...(convId ? { convId } : {}) });
  c.state = await c.next((m) => m.type === 'state');
  return c;
};

test('no PIN set: everything as before', async () => {
  assert.deepEqual((await call('/chat-lock')).json, { set: false, locked: false });
  assert.equal((await call('/conversations')).status, 200);
  assert.equal((await call('/conversations/c-old')).status, 200);
  assert.equal((await call('/memory')).status, 200);
});

test('setting the PIN: 4 to 12 digits, hashed, the window that set it stays open and no other', async () => {
  for (const pin of ['12', '1234567890123', 'abcd', 1234]) assert.equal((await post('/chat-lock/pin', { pin })).status, 403, String(pin));
  assert.equal((await post('/chat-lock/pin', { pin: PIN })).status, 200);
  const file = fs.readFileSync(path.join(rig.cfg.dataDir, 'chat-lock.json'), 'utf8');
  assert.ok(!file.includes(PIN) && JSON.parse(file).salt && JSON.parse(file).hash);
  assert.deepEqual((await call('/chat-lock')).json, { set: true, locked: false, digits: 4 });
  assert.equal((await call('/chat-lock', { win: KEY('b') })).json.locked, true);
});

test('locked: every route that gives away a chat answers 423 and holds none of its words', async () => {
  const win = KEY('b');
  const routes = [['GET', '/conversations'], ['GET', '/conversations/c-old'], ['PATCH', '/conversations/c-old', { title: 'x' }], ['DELETE', '/conversations/c-old'],
    ['GET', '/memory'], ['POST', '/memory/items', { kind: 'fact', text: 'x' }], ['DELETE', '/memory', { all: true }], ['GET', '/audit'], ['POST', '/conversations/c-old/images']];
  for (const [method, p, body] of routes) {
    const r = await call(p, { method, body, win });
    assert.equal(r.status, 423, `${method} ${p}`);
    assert.equal(r.json.locked, true);
    assert.ok(!r.text.includes(SECRET));
  }
  assert.deepEqual((await call('/memory/greeting', { win })).json, { thread: null });
  const state = await call('/state', { win });
  assert.ok(!state.text.includes(SECRET));
  assert.equal((await call('/conversations/c-nothing', { win })).status, 404); // so that a lost message is still noticed
  assert.equal(rig.conversations.get('c-old').title, `Plan the ${SECRET}`);
  // no window key at all is locked too
  assert.equal((await request(`${api.url}/api/conversations`, { headers: { authorization: `Bearer ${api.uiToken}` } })).status, 423);
});

test('two windows: the open one hears all, the locked one only its own chat', async () => {
  const open = await socket(KEY('a'), 'c-old'); // unlocked by setting the PIN
  const shut = await socket(KEY('c'), 'c-mine');
  assert.ok(JSON.stringify(open.state).includes(SECRET));
  assert.ok(!JSON.stringify(shut.state).includes(SECRET));

  // the locked window talks in a new chat of its own
  rig.model.script({ content: 'Hello from me.' });
  shut.send({ type: 'chat.send', convId: 'c-mine', text: 'locked but talking' });
  await shut.next((m) => m.type === 'chat.done' && m.convId === 'c-mine');
  assert.ok(shut.messages.some((m) => m.type === 'chat.title' && m.title === 'locked but talking'));
  assert.equal((await call('/conversations/c-mine', { win: KEY('c') })).status, 200);
  assert.equal((await call('/conversations/c-mine', { win: KEY('b') })).status, 423);

  // what happens in another chat does not reach it
  rig.model.script({ content: `More about the ${SECRET}.` });
  const before = shut.messages.length;
  open.send({ type: 'chat.send', convId: 'c-old', text: `again the ${SECRET}` });
  await open.next((m) => m.type === 'chat.done' && m.convId === 'c-old');
  rig.bus.publish('chat.title', { convId: 'c-old', title: SECRET });
  rig.bus.publish('memory.added', { id: 'i1', text: SECRET, convId: 'c-old' });
  await shut.next((m) => m.type === 'conversations.changed');
  await new Promise((r) => setTimeout(r, 100));
  const heard = shut.messages.slice(before);
  assert.ok(!JSON.stringify(heard).includes(SECRET), JSON.stringify(heard));
  assert.ok(!heard.some((m) => m.convId === 'c-old' || m.id === 'c-old'));

  // and it cannot reach into it: not by naming it, not by writing into it, not by reading the memory back
  shut.send({ type: 'hello', clientId: 't', convId: 'c-old' });
  const again = await shut.next((m) => m.type === 'state' && m.conversation.id === 'c-old');
  assert.equal(again.conversation.locked, true);
  assert.ok(!JSON.stringify(again).includes(SECRET));
  shut.send({ type: 'chat.open', convId: 'c-old' });
  shut.send({ type: 'chat.send', id: 'm1', convId: 'c-old', text: 'what did we say?' });
  const refused = await shut.next((m) => m.type === 'chat.error' && m.id === 'm1');
  assert.equal(refused.unsent, true);
  shut.send({ type: 'action.invoke', id: 'r1', name: 'list_memories' });
  assert.equal((await shut.next((m) => m.type === 'action.result' && m.id === 'r1')).ok, false);
  assert.equal((await call('/conversations/c-old', { win: KEY('c') })).status, 423);
  assert.equal((await call('/conversations/c-mine', { win: KEY('c') })).status, 200);
  await open.close(); await shut.close();
});

test('unlock, Lock, and 15 idle minutes', async () => {
  const win = KEY('d');
  assert.equal((await post('/chat-lock/unlock', { pin: PIN }, 'short')).status, 403);
  assert.equal((await post('/chat-lock/unlock', { pin: PIN }, win)).status, 200);
  assert.equal((await call('/conversations', { win })).status, 200);
  await post('/chat-lock/lock', {}, win);
  assert.equal((await call('/conversations', { win })).status, 423);
  await post('/chat-lock/unlock', { pin: PIN }, win);
  time += IDLE_MS - 1000;
  await post('/chat-lock/touch', {}, win);
  time += IDLE_MS - 1000;
  assert.equal((await call('/conversations', { win })).status, 200);
  time += 2000;
  assert.equal((await call('/conversations', { win })).status, 423);
  await post('/chat-lock/touch', {}, win); // touching does not open
  assert.equal((await call('/conversations', { win })).status, 423);
});

test('wrong tries are limited, and the PIN is in no log', async () => {
  const win = KEY('e');
  for (let i = 0; i < 4; i++) assert.equal((await post('/chat-lock/unlock', { pin: '9999' }, win)).status, 403);
  const fifth = await post('/chat-lock/unlock', { pin: '9999' }, win);
  assert.equal(fifth.status, 429);
  assert.ok(fifth.json.until > time);
  assert.equal((await post('/chat-lock/unlock', { pin: PIN }, win)).status, 429, 'the right PIN waits too');
  assert.equal((await post('/chat-lock/pin', { current: PIN, pin: null }, win)).status, 429);
  time = fifth.json.until + 1;
  assert.equal((await post('/chat-lock/unlock', { pin: PIN }, win)).status, 200);
  const log = JSON.stringify(rig.audit.tail(100));
  assert.ok(log.includes('chat_unlock') && !log.includes(`"${PIN}"`) && !log.includes('"9999"')); // quoted: a hash may hold any four digits
});

test('a restart locks every window', async () => {
  const fresh = createChatLock({ dataDir: rig.cfg.dataDir, scryptN: 1024, now: () => time });
  assert.equal(fresh.locked(fresh.who({ deviceId: 'legacy' }, KEY('e'))), true);
});

test('change and remove need the current PIN; other windows lock when it changes', async () => {
  const win = KEY('f');
  await post('/chat-lock/unlock', { pin: PIN }, KEY('g'));
  assert.equal((await post('/chat-lock/pin', { pin: '2468' }, win)).status, 403);
  assert.equal((await post('/chat-lock/pin', { current: '0000', pin: null }, win)).status, 403);
  assert.equal((await post('/chat-lock/pin', { current: PIN, pin: '246810' }, win)).status, 200);
  assert.equal((await call('/conversations', { win: KEY('g') })).status, 423);
  assert.equal((await post('/chat-lock/pin', { current: '246810', pin: null }, win)).status, 200);
  assert.deepEqual((await call('/chat-lock', { win: KEY('g') })).json, { set: false, locked: false });
  assert.ok(!fs.existsSync(path.join(rig.cfg.dataDir, 'chat-lock.json')));
});

test('a damaged file locks rather than opens', () => {
  const dir = tmpDir('lock');
  try {
    fs.writeFileSync(path.join(dir, 'chat-lock.json'), '{ half');
    const l = createChatLock({ dataDir: dir });
    const w = l.who(null, KEY('a'));
    assert.equal(l.locked(w), true);
    assert.equal(l.unlock(w, PIN).ok, false);
  } finally { rmDir(dir); }
});

test('the command takes the PIN from standard input only', () => {
  // an argument is refused before anything is written, so this touches no data
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'chat-lock.js'), '1234'], { encoding: 'utf8', input: '' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not given as an argument/);
});

test('a message from a locked window: no recall, no list_memories, nothing from the diary; what he knows of the person stays', async () => {
  await post('/chat-lock/pin', { pin: PIN }, KEY('h'));
  const { store } = rig.mind;
  store.put({ kind: 'fact', text: 'Is allergic to walnuts.', by: 'user', sure: 'told' });
  const day = new Date().toISOString();
  store.putEpisode({ convId: 'c-old', from: day, to: day, title: 'The cello lessons', text: 'He chose a teacher in Ravensworth for the cello lessons.', mood: '', open: [], people: [], cues: ['cello', 'lessons', 'teacher'], strength: 0.9, sensitive: false, tainted: false });
  const ask = async (win, convId) => {
    const c = await socket(win, convId);
    const from = rig.model.requests.length;
    rig.model.script({ toolCalls: [{ name: 'recall', arguments: '{"query":"cello lessons"}' }, { name: 'list_memories', arguments: '{}' }] });
    rig.model.script({ content: 'Right.' });
    c.send({ type: 'chat.send', convId, text: 'Which teacher did I choose for my cello lessons?' });
    await c.next((m) => m.type === 'chat.done' && m.convId === convId);
    await c.close();
    const sent = rig.model.requests.slice(from).map((r) => JSON.stringify(r.body ?? r)).join('\n');
    return { sent, tools: rig.conversations.get(convId).messages.filter((m) => m.role === 'tool').map((m) => m.content) };
  };
  const shut = await ask(KEY('i'), 'c-shut');
  assert.equal(shut.tools.length, 2);
  for (const t of shut.tools) assert.match(t, /chats are locked\. They can be opened with the padlock/i);
  assert.ok(!shut.sent.includes('Ravensworth'), 'the diary stays shut');
  assert.ok(shut.sent.includes('walnuts'), 'the facts stay');
  await post('/chat-lock/unlock', { pin: PIN }, KEY('j'));
  const open = await ask(KEY('j'), 'c-open');
  assert.ok(open.sent.includes('Ravensworth'), 'unlocked, it comes to mind');
  assert.ok(open.tools.every((t) => !/locked/i.test(t)));
});

test('voice: what is said in a locked window carries the lock into the turn, asked when the turn starts', async () => {
  const cfg = { ...loadConfig({ only: ['voice.json'] }).voice, enabled: true };
  const turns = [];
  const voice = createVoice({ voiceCfg: cfg, vad: createVad(cfg.vad), targetState: { get: () => 'pc' }, orchestrator: { isBusy: () => false, runTurn: async (t) => { turns.push(t.chatsLocked); return { ok: true }; } }, labelOf: String, stt: async () => ({ text: 'how are you', language: 'en' }), tts: null, send() {}, sendBinary() {} });
  let shut = true;
  const c = { chatsLocked: () => shut };
  for (const now of [true, false]) {
    voice.start(c, { mode: 'push_to_talk', convId: 'c-v' });
    shut = now;
    voice.onBinary(c, frame(MIC, Buffer.alloc(9600, 40)));
    voice.stop(c);
    await waitFor(() => turns.length === (now ? 1 : 2));
  }
  assert.deepEqual(turns, [true, false]);
});
