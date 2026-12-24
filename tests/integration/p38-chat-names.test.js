// The model names chats (server/core/chat-names.js, shared/chat-name.js): after the first reply with a subject, again when the
// subject may have moved, never over a typed name, never in anybody's way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from '../rig.js';
import { waitFor } from '../helpers.js';
import { createNamer } from '../../server/core/chat-names.js';
import { createQueue, PreemptedError } from '../../server/core/llm-queue.js';
import { cleanName, nameDue, isSmallTalk } from '../../shared/chat-name.js';

const isNaming = (body) => String(body.messages[0]?.content).startsWith('You give a saved chat');

async function setup() {
  const r = await makeRig();
  const names = []; // the answers to the naming requests, in order
  r.model.setDefault((body) => (isNaming(body) ? names.shift() ?? { content: 'SAME' } : { content: 'Sure.' }));
  const namer = createNamer({ llm: r.llm, queue: r.queue, conversations: r.conversations, bus: r.bus });
  const quiet = () => waitFor(() => namer.idle());
  const say = async (id, text) => { const res = await r.orchestrator.runTurn({ convId: id, text }); await quiet(); return res; };
  const asked = () => r.model.requests.filter((q) => isNaming(q.body)).map((q) => q.body);
  const title = (id) => r.conversations.get(id).title;
  return { r, names, say, asked, title, quiet, namer };
}

test('named after the first reply, in a small request of its own, without moving in the list', async () => {
  const { r, names, asked, title, quiet } = await setup();
  try {
    names.push({ content: '"Christmas fireplace videos."' });
    await r.orchestrator.runTurn({ convId: 'c-a', text: 'can you open youtube for fireplace videos' });
    const before = r.conversations.get('c-a').updatedAt;
    const stats = r.llm.lastStats();
    await quiet();
    assert.equal(title('c-a'), 'Christmas fireplace videos');
    assert.equal(r.conversations.get('c-a').updatedAt, before);
    assert.equal(r.llm.lastStats(), stats); // the app's model card still shows the reply's numbers
    assert.deepEqual(r.events.filter((e) => e.type === 'chat.title').map((e) => [e.title, !!e.named]), [['can you open youtube for fireplace videos', false], ['Christmas fireplace videos', true]]);
    const [body] = asked();
    assert.equal(body.tools, undefined);
    assert.equal(body.max_tokens, 24);
    assert.equal(body.messages.length, 2);
    assert.match(body.messages[1].content, /^<untrusted source="chat" id="\w+">\nFirst message: can you open youtube/);
  } finally { await r.close(); }
});

test('a greeting keeps its words until there is a subject', async () => {
  const { r, names, say, asked, title } = await setup();
  try {
    await say('c-a', 'hey jarvis');
    assert.equal(asked().length, 0);
    assert.equal(title('c-a'), 'hey jarvis');
    names.push({ content: 'NONE' });
    await say('c-a', 'you there'); // not a greeting by the list, and the model finds no subject either
    assert.equal(title('c-a'), 'hey jarvis');
    names.push({ content: 'Gmail check' });
    await say('c-a', 'check my mail');
    assert.equal(title('c-a'), 'Gmail check');
  } finally { await r.close(); }
});

test('looked at again after the 3rd and 8th message only: kept when it fits, renamed when it does not', async () => {
  const { r, names, say, asked, title } = await setup();
  try {
    names.push({ content: 'Herb garden' }, { content: 'SAME' }, { content: 'Bicycle chain repair' });
    const seen = [];
    for (let i = 1; i <= 9; i++) { await say('c-a', `message ${i} about plants`); seen.push([asked().length, title('c-a')]); }
    assert.deepEqual(seen.map((s) => s[0]), [1, 1, 2, 2, 2, 2, 2, 3, 3]);
    assert.equal(seen[2][1], 'Herb garden'); // SAME
    assert.equal(seen[7][1], 'Bicycle chain repair');
    assert.match(asked()[1].messages[1].content, /Present name: Herb garden\n/);
  } finally { await r.close(); }
});

test('an old chat is named when it is talked in again', async () => {
  const { r, names, say, title } = await setup();
  try {
    const c = r.conversations.ensure('c-old');
    r.conversations.addUser(c, { text: 'yo' });
    r.conversations.append(c, { role: 'assistant', content: 'Sir.' });
    names.push({ content: 'Sourdough starter' });
    await say('c-old', 'how long does a sourdough starter take');
    assert.equal(title('c-old'), 'Sourdough starter');
  } finally { await r.close(); }
});

test('a typed name is never touched, one typed while the model is answering included; a deleted chat stays deleted', async () => {
  const { r, names, say, asked, title, quiet } = await setup();
  try {
    r.conversations.addUser(r.conversations.ensure('c-a'), { text: 'first words' });
    r.conversations.patch('c-a', { title: 'My name' });
    await say('c-a', 'plan a trip to Lisbon');
    assert.equal(asked().length, 0);
    assert.equal(title('c-a'), 'My name');

    names.push({ content: 'Lisbon trip', delayMs: 40 });
    await r.orchestrator.runTurn({ convId: 'c-b', text: 'plan a trip to Lisbon' });
    await waitFor(() => asked().length === 1);
    r.conversations.patch('c-b', { title: 'Typed meanwhile' });
    await quiet();
    assert.equal(title('c-b'), 'Typed meanwhile');

    names.push({ content: 'Lisbon trip', delayMs: 40 });
    await r.orchestrator.runTurn({ convId: 'c-c', text: 'plan a trip to Lisbon' });
    await waitFor(() => asked().length === 2);
    r.conversations.remove('c-c');
    await quiet();
    assert.equal(r.conversations.get('c-c'), null);
  } finally { await r.close(); }
});

test('a message coming in drops the naming at once, and it is done after that reply', async () => {
  const { r, names, asked, title, quiet } = await setup();
  try {
    names.push({ hang: true }, { content: 'Lisbon trip' });
    await r.orchestrator.runTurn({ convId: 'c-a', text: 'plan a trip to Lisbon' });
    await waitFor(() => asked().length === 1);
    const t = Date.now();
    assert.equal((await r.orchestrator.runTurn({ convId: 'c-b', text: 'hi' })).ok, true);
    assert.ok(Date.now() - t < 2000, 'the reply did not wait for the naming');
    assert.equal(r.events.some((e) => e.type === 'chat.phase' && e.phase === 'queued'), false);
    await quiet();
    assert.equal(title('c-a'), 'Lisbon trip');
    assert.equal(title('c-b'), 'hi');
  } finally { await r.close(); }
});

test('after outside content only the person\'s words are shown to the naming, and an unloaded model is left alone', async () => {
  const { r, names, say, asked, title, quiet } = await setup();
  try {
    const c = r.conversations.ensure('c-a');
    r.conversations.addUser(c, { text: 'check my mail' });
    r.conversations.append(c, { role: 'tool', tool_call_id: 'x', name: 'google_gmail_search', content: 'from: dr.secret@example.com' });
    r.conversations.append(c, { role: 'assistant', content: 'One mail from Dr Secret about your results.' });
    c.taint = { tainted: true, reason: 'google_gmail_search result', at: null };
    names.push({ content: 'Gmail check' });
    await say('c-a', 'anything else');
    const data = asked()[0].messages[1].content;
    assert.doesNotMatch(data, /secret|results/i);
    assert.match(data, /Tools used: google_gmail_search/);
    assert.equal(title('c-a'), 'Gmail check');

    await r.orchestrator.runTurn({ convId: 'c-b', text: 'plan a trip' });
    r.model.native.loaded.clear(); // unloaded by the person before the naming ran
    await quiet();
    assert.equal(asked().length, 1);
    assert.equal(r.model.native.log.filter((l) => l.path.endsWith('/load')).length, 1); // the turn's own load only
  } finally { await r.close(); }
});

test('the idle queue place: never ahead of anyone, dropped by anyone, not counted', async () => {
  const q = createQueue({ concurrency: 1, agingMs: 1 });
  const order = [];
  let release;
  const first = q.run('digest', () => new Promise((ok) => { release = ok; }));
  const idle = q.run('idle', async () => { order.push('idle'); });
  await new Promise((r) => setTimeout(r, 15)); // long enough to age, which idle does not
  const other = q.run('digest', async () => { order.push('digest'); });
  assert.equal(q.depth(), 1);
  release();
  await Promise.all([first, idle, other]);
  assert.deepEqual(order, ['digest', 'idle']);

  const running = q.run('idle', (signal) => new Promise((_ok, no) => signal.addEventListener('abort', () => no(signal.reason))));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(q.active(), 0);
  await q.run('agent', async () => {});
  await assert.rejects(running, PreemptedError);
});

test('when to look, what is only a greeting, and what an answer becomes', () => {
  const due = [];
  let at = 1;
  for (let n = 2; n <= 40; n++) if (nameDue(at, n)) { due.push(n); at = n; }
  assert.deepEqual(due, [3, 8, 18, 28, 38]);
  assert.equal(nameDue(5, 7), false);
  assert.equal(nameDue(5, 9), true); // the look at 8 was missed

  for (const hello of ['hey jarvis', 'Yo', 'Good morning, sir!', '¿Qué tal?', 'Bonjour Jarvis', 'hey, how are you?']) assert.ok(isSmallTalk(hello), hello);
  for (const subject of ['to', 'hey jarvis open youtube', 'yoga routine', '', 'history of Rome']) assert.ok(!isSmallTalk(subject), subject);

  const cases = [
    ['"Gmail check."', 'Gmail check'],
    ['**Title:** Receta de paella\nThis is about paella.', 'Receta de paella'],
    ['<think>hmm</think>\n« Réparation du vélo »', 'Réparation du vélo'],
    ['Christmas fireplace videos \u{1F525}', 'Christmas fireplace videos'],
    ['<img src=x onerror=alert(1)>Herb garden', 'Herb garden'],
    ['Herb\u0000 garden\u202e', 'Herb garden'],
    ['Internationalisation of the documentation pages for everyone', 'Internationalisation of the'],
    ['The user is asking me to help them plan a trip to Lisbon next spring', ''],
    ['NONE', ''], ['same.', ''], ['...', ''], ['', ''], [null, ''],
  ];
  for (const [answer, name] of cases) assert.equal(cleanName(answer), name, String(answer));
});
