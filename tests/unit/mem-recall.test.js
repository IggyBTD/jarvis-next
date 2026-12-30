// What comes to mind, and above all what does not. Every person and fact here is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../server/memory/store.js';
import { createRecall } from '../../server/memory/recall.js';
import { createConversations } from '../../server/core/conversations.js';
import { markTainted } from '../../server/core/taint.js';

const DAY = 86400000;
const said = (convId, ts) => ({ convId, ts, quote: 'as he said' });
const KNOWN = {
  sister: { kind: 'person', text: 'Marta is his sister; she studies medicine in Lyon', cues: ['sister', 'hermana', 'soeur', 'medicine', 'medicina', 'médecine', 'Lyon'], people: ['Marta'] },
  tulips: { kind: 'fact', text: 'Marta loves yellow tulips', cues: ['tulips', 'flowers', 'tulipanes', 'flores', 'tulipes', 'fleurs', 'present', 'regalo', 'cadeau'], people: ['Marta'] },
  exam: { kind: 'thread', text: 'Physics exam', at: '2026-12-28', cues: ['physics exam', 'physics', 'examen de física', 'física', 'examen de physique', 'physique'] },
  bike: { kind: 'fact', text: 'The bike lock is in the blue drawer', by: 'user' },
  python: { kind: 'habit', text: 'Wants Python with type hints and no classes', cues: ['python', 'script', 'type hints'] },
  chess: { kind: 'pattern', text: 'Plays chess when he cannot sleep', cues: ['chess', 'ajedrez', 'échecs', 'insomnia', 'insomnio', 'insomnie'], sure: 'guess' },
  mum: { kind: 'person', text: 'His mother is being treated for cancer', cues: ['mother', 'cancer', 'treatment', 'cáncer', 'tratamiento', 'traitement', 'hospital', 'hôpital'], people: ['mother'], sensitive: true },
  panic: { kind: 'fact', text: 'Has had panic attacks before exams', cues: ['panic attacks', 'ataques de pánico', "crises d'angoisse", 'anxiety', 'ansiedad'], sensitive: true },
  toast: { kind: 'joke', text: 'The toaster is the only appliance that ever beat JARVIS', cues: ['toaster', 'toast', 'tostadora', 'grille-pain'] },
  counsel: { kind: 'own', text: 'Advised against buying the used motorbike', cues: ['motorbike', 'moto', 'motorcycle'] },
  will: { kind: 'person', text: 'Will is his flatmate and cooks badly', cues: ['flatmate', 'compañero de piso', 'colocataire'], people: ['Will'] },
};
function rig(t, which = Object.keys(KNOWN), conversations = null) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const clock = { t: +new Date(2026, 11, 25, 12) };
  const now = () => new Date(clock.t);
  const store = createStore({ dataDir, now });
  const ids = Object.fromEntries(which.map((k) => [k, store.put({ strength: 0.6, ...KNOWN[k] }).id]));
  const recall = createRecall({ store, conversations, now });
  let n = 0;
  const names = (text, o = {}) => recall.forTurn({ text, convId: `c-${n += 1}`, ...o }).ids.map((id) => Object.keys(ids).find((k) => ids[k] === id));
  return { store, recall, ids, clock, names, dataDir };
}

test('ordinary messages bring nothing to mind', (t) => {
  const { names } = rig(t);
  const quiet = ['pause the music', 'Hey Jarvis, open Spotify', 'good morning', 'thanks', 'how are you?', 'set a timer for 10 minutes', 'turn off the screen', 'yes', 'do it', 'what time is it?', 'will it rain tomorrow?', 'What is the capital of Peru?', "what's 15% of 80?", 'I have a question about the last thing you said', 'write an email to my landlord about the broken window', 'can you help me with something at work today?', 'why is the sky blue', 'Will this work better?',
    'what do penguins eat with their flowers?', 'why is python so slow?', '¿qué país exporta más flores?', 'summarise this page', 'what do you think of the new phone', 'play something calm', 'I am going to bed', 'open the physics folder', 'make it shorter please', 'who won the match last night?', 'how do I get a stain out of a shirt', 'mark this as done',
    'pon música', 'buenos días', '¿qué tiempo hace mañana?', 'sube el volumen', '¿cuánto es 20 más 30?', 'escribe un correo a mi casero', 'no entiendo lo que dices', 'gracias, eso es todo', 'mets de la musique', 'quelle heure est-il', 'merci beaucoup', 'je ne comprends pas ta réponse', 'écris un message à mon propriétaire', 'baisse le volume', 'comment faire une omelette ?'];
  for (const m of quiet) assert.deepEqual(names(m), [], m);
});

test('the right memory comes for the message it belongs to, in three languages', (t) => {
  const { names } = rig(t);
  const right = { 'What should I get my sister for her birthday?': ['sister', 'tulips'], 'Marta is visiting next month, where should we eat?': ['sister'], 'tell me about Marta': ['sister'], '¿Qué le regalo a mi hermana?': ['sister'], 'Que puis-je offrir à ma sœur ?': ['sister'], 'I need flowers for a dinner': ['tulips'],
    'How should I revise physics this weekend?': ['exam'], '¿Cómo preparo el examen de física?': ['exam'], 'Aide-moi à réviser la physique': ['exam'], 'What do I have on Monday?': ['exam'], 'where is my bike lock?': ['bike'], 'suggest some flowers for the table': ['tulips'], 'find me a present for Marta': ['tulips'], 'Write a python script that renames files': ['python'],
    'Fancy a game of chess?': ['chess'], 'No puedo dormir, tengo insomnio otra vez': ['chess'], 'on joue aux échecs ?': ['chess'], 'I am looking at a motorbike again': ['counsel'], 'The toaster is broken': ['toast'], 'I had dinner with Will and it was awful food': ['will'] };
  for (const [m, want] of Object.entries(right)) { const got = names(m); for (const w of want) assert.ok(got.includes(w), `${m}: ${got}`); assert.ok(!got.includes('mum') && !got.includes('panic'), m); }
});

test('delicate things only when he speaks of them himself, never in a tainted chat', (t) => {
  const { names } = rig(t);
  for (const m of ['My mother is making dinner on Sunday', 'My biology essay is about cancer cells', 'What causes panic attacks?', 'My exam is on Monday and I need a plan', 'Mi madre viene a comer', 'Which hospital is the biggest in Europe?']) { const got = names(m); assert.ok(!got.includes('mum') && !got.includes('panic'), `${m}: ${got}`); }
  assert.ok(names("My mum's cancer treatment starts again on Monday").includes('mum'));
  assert.ok(names('Mi madre vuelve al hospital').includes('mum'));
  assert.ok(names("Ma mère retourne à l'hôpital").includes('mum'));
  assert.ok(names('I had another panic attack, the anxiety is back').includes('panic'));
  assert.deepEqual(names("My mum's cancer treatment starts again on Monday", { tainted: true }).filter((x) => x === 'mum'), []);
});

test('a direct question brings what he told, faded or delicate; the words around it do not', (t) => {
  const { store, recall, clock } = rig(t, []);
  store.put({ kind: 'thread', text: 'Has a funeral in Bergen on 24 November 2026.', at: '2026-11-24', cues: ['funeral', 'entierro', 'enterrement', 'Bergen'], strength: 0.5 });
  const test_ = store.put({ kind: 'thread', text: 'Driving test', at: '2026-11-20', cues: ['driving test', 'examen de conducir'], strength: 0.4 });
  store.change(test_.id, { state: 'done' });
  clock.t += 20 * DAY;
  let n = 0;
  const ask = (text) => recall.forTurn({ text, convId: `d-${n += 1}` }).text;
  for (const m of ['how far is Bergen from Oslo by train?', 'my mother wants me to cook on Sunday', 'the driving test is hard for most people', 'what is my best option here?']) assert.equal(ask(m), '', m);
  assert.match(ask("when was my grandmother's funeral?"), /funeral in Bergen/);
  assert.match(ask('¿Cuándo fue el entierro de mi abuela?'), /funeral in Bergen/);
  assert.match(ask('when was my driving test?'), /Driving test/);
});

test('a joke rests after use and never stands beside bad news', (t) => {
  const { names, clock } = rig(t);
  assert.deepEqual(names('I failed the exam and burned the toast'), []);
  assert.deepEqual(names('The toaster is on fire', { kind: 'serious' }), []);
  assert.deepEqual(names('Should I buy a new toaster?', { kind: 'counsel' }), []);
  assert.deepEqual(names('Should I buy that motorbike?', { kind: 'counsel' }), ['counsel']);
  assert.deepEqual(names('Tell me about the toaster', { kind: 'danger' }), []);
  assert.deepEqual(names('The toaster is broken'), ['toast']);
  clock.t += 4 * DAY;
  assert.deepEqual(names('The toaster is broken'), []);
  clock.t += 2 * DAY;
  assert.deepEqual(names('The toaster is broken'), ['toast']);
});

test('the limits: four, 700 characters, less when spoken, nothing learned in this very chat, long texts need more', (t) => {
  const { store, recall } = rig(t, []);
  for (let i = 0; i < 9; i++) store.put({ kind: 'fact', text: `Garden note ${'abcdefghi'[i]}: ${`${'klmnopqrs'[i].repeat(7)} `.repeat(26)}`, cues: ['garden'] });
  const a = recall.forTurn({ text: 'What shall I do in the garden?', convId: 'c-a' });
  assert.ok(a.ids.length > 1 && a.ids.length <= 4 && a.text.length <= 700, `${a.ids.length} ${a.text.length}`);
  assert.doesNotMatch(a.text, /m-[0-9a-f]/);
  const b = recall.forTurn({ text: 'And the garden after that?', convId: 'c-a' }); // they come again since 2026-12-30 (owner, RV-27), within the same limits
  assert.ok(b.ids.length > 1 && b.ids.length <= 4 && b.text.length <= 700, `${b.ids.length} ${b.text.length}`);
  assert.ok(recall.forTurn({ text: 'What shall I do in the garden?', convId: 'c-v', voice: true }).ids.length <= 2);
  store.put({ kind: 'fact', text: 'Is building a kayak', cues: ['kayak'], sources: [{ convId: 'c-k', ts: '1', quote: 'I am building a kayak' }] });
  assert.equal(recall.forTurn({ text: 'What wood should I use for a kayak?', convId: 'c-k' }).ids.length, 0);
  assert.equal(recall.forTurn({ text: 'What wood should I use for a kayak?', convId: 'c-n' }).ids.length, 1);
  const essay = `Correct this text: ${'harbour lantern copper velvet orchard thunder pigeon marble cactus ribbon saddle walnut glacier compass turbine feather anchor basket candle meadow quartz sparrow violin wagon zebra '.split(' ').join(' and the ')} kayak`;
  assert.equal(recall.forTurn({ text: essay, convId: 'c-e' }).ids.length, 0);
  assert.equal(recall.forTurn({ text: 'What is in it?\n<attached-file name="a.txt">\nkayak kayak\n</attached-file>', convId: 'c-f' }).ids.length, 0);
});

test('a line says when and how sure', (t) => {
  const { recall, store, ids, clock } = rig(t);
  const line = (text) => recall.forTurn({ text, convId: `x-${text}` }).text;
  assert.match(line('Fancy a game of chess?'), /cannot sleep \(you believe so, not certain\)/);
  assert.match(line('where is my bike lock?'), /^- The bike lock is in the blue drawer \(he said so, today\)$/);
  assert.match(line('How should I revise physics?'), /Physics exam \(due 28 December\)/);
  store.change(ids.python, { text: 'Wants Python with type hints; classes are fine' });
  clock.t += 3 * DAY;
  assert.match(line('Write a python script that renames files'), /classes are fine \(he said so, 25 December; until 25 December: .*no classes\)/);
});

test('the diary comes only when no memory does, and says it is a summary', (t) => {
  const { store, recall } = rig(t, []);
  store.putEpisode({ convId: 'c-old', from: '2026-12-20', to: '2026-12-20', title: 'Kayak', text: 'He planned a kayak trip to the island.', cues: ['kayak', 'island'] });
  const ask = (convId) => recall.forTurn({ text: 'Should I take the kayak to the island?', convId }).text;
  assert.equal(ask('a'), '- 20 December, from your diary (your summary, not his words): He planned a kayak trip to the island.');
  assert.equal(recall.search('kayak')[0].sure, 'guess');
  store.put({ kind: 'fact', text: 'Built his own kayak', cues: ['kayak'] });
  assert.match(ask('b'), /^- Built his own kayak \(he said so, today\)$/);
});

test('a diary entry brings his own line from that chat, unless he had it forgotten or the chat is private', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-diary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const conversations = createConversations({ dir, now: () => new Date(2026, 10, 27, 12) });
  const { store, recall } = rig(t, [], conversations);
  const chat = (id, text, hidden) => { const c = conversations.ensure(id); conversations.addUser(c, { text, private: hidden }); store.putEpisode({ convId: id, from: '2026-11-27', to: '2026-11-27', title: 'Oslo trip planning', text: 'He asked what to see in Oslo.' }); return c.messages[0].ts; };
  const ts = chat('c-oslo', "I'm going to Oslo with Nora on the 12th of December, what should we see?");
  const found = () => recall.search('Oslo trip').map((r) => r.text);
  assert.deepEqual(found(), ['Oslo trip planning: He asked what to see in Oslo.', "He said: I'm going to Oslo with Nora on the 12th of December, what should we see?"]);
  store.remove(store.put({ kind: 'fact', text: 'Nora has a red scarf', sources: [said('c-oslo', ts)] }).id);
  assert.deepEqual(found(), ['Oslo trip planning: He asked what to see in Oslo.']);
  chat('c-hidden', 'Oslo in secret with Per', true);
  assert.ok(!found().some((x) => /Per/.test(x)));
});

test('a faded memory needs more than one cue', (t) => {
  const { store, recall, clock } = rig(t, []);
  store.put({ kind: 'fact', text: 'Saw a heron by the canal', cues: ['heron', 'canal'], strength: 0.5 });
  clock.t += 60 * DAY;
  assert.equal(recall.forTurn({ text: 'Is there a path along the canal?', convId: 'a' }).ids.length, 0);
  assert.equal(recall.forTurn({ text: 'Which bird stands by the canal, a heron?', convId: 'b' }).ids.length, 1);
});

test('always in mind: the strongest before the first night, then the story and what he asked for since, nothing delicate', (t) => {
  const { recall, store, ids } = rig(t);
  const first = recall.always();
  assert.match(first, /bike lock[\s\S]*Marta/);
  assert.doesNotMatch(first, /cancer|panic|toaster|cannot sleep/);
  store.setStory([{ part: 'who', text: 'A student with a sister in Lyon.', from: [ids.sister] }, { part: 'now', text: 'His mother is ill.', from: [ids.mum] }, { part: 'us', text: 'Short answers.', from: [ids.python] }]);
  assert.equal(recall.always(), 'Who he is:\n- A student with a sister in Lyon.\nBetween you:\n- Short answers.\nHe also asked you to remember:\n- The bike lock is in the blue drawer');
  for (let i = 0; i < 40; i++) store.put({ kind: 'fact', by: 'user', text: `${'abcdefghijklmnopqrstuvwxyz'[i % 26].repeat(5 + i)} ${'note '.repeat(12)}` });
  assert.ok(recall.always().length <= 1800);
  assert.equal(rig(t, []).recall.always(), '');
});

test('the greeting: one thread whose day has come, once, one a day, never delicate, in its language', (t) => {
  const { recall, store, clock } = rig(t, []);
  assert.equal(recall.greetingThread({}), null);
  store.put({ kind: 'thread', text: 'Resultado de la biopsia', at: '2026-12-25', cues: ['biopsia'], sensitive: true });
  const exam = store.put({ kind: 'thread', text: 'Tiene el examen de química', at: '2026-12-25', cues: ['examen de química'] });
  store.put({ kind: 'thread', text: 'Call the plumber about the tap', at: '2026-12-24', cues: ['the plumber'] });
  store.put({ kind: 'thread', text: 'The boat race', at: '2026-12-12', cues: ['boat race'] });
  assert.deepEqual(recall.greetingThread({}).text, 'The plumber: that was due yesterday, sir. Is it settled?'); // at noon the exam may not be over
  clock.t = +new Date(2026, 11, 25, 19);
  const one = recall.greetingThread({ now: new Date(clock.t) });
  assert.deepEqual(one, { id: exam.id, text: 'Examen de química: fue hoy, señor. ¿Qué tal fue?' });
  assert.deepEqual(recall.greetingSeen(exam.id), { ok: true });
  assert.equal(recall.greetingThread({}), null);
  clock.t += DAY;
  assert.match(recall.greetingThread({}).text, /plumber/);
  store.setSettings({ forward: false });
  assert.equal(recall.greetingThread({}), null);
  store.setSettings({ forward: true });
  store.put({ kind: 'thread', text: 'The physics paper', at: '2026-12-26', ask: 'The physics paper is behind you, sir. Survivable?' });
  clock.t = +new Date(2026, 11, 26, 20);
  assert.equal(recall.greetingThread({}).text, 'The physics paper is behind you, sir. Survivable?');
});

test('the recall tool: archived memories, the diary and the words of old chats, by subject and by time', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-conv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = { t: +new Date(2026, 2, 10, 12) };
  const conversations = createConversations({ dir, now: () => new Date(at.t) });
  const chat = (id, user, assistant, more = () => {}) => { const c = conversations.ensure(id); conversations.addUser(c, { text: user }); conversations.append(c, { role: 'assistant', content: assistant }); more(c); conversations.save(c); return c; };
  chat('c-kayak', 'I want to paddle my kayak to the island', 'The tide turns at noon, sir.');
  at.t = +new Date(2026, 11, 17, 12);
  chat('c-soup', 'The leek soup needs more salt\n<attached-file name="x">\nzeppelin\n</attached-file>', 'A pinch of nutmeg, sir.', (c) => conversations.append(c, { role: 'tool', name: 'web_fetch', tool_call_id: '1', content: 'zeppelin recipe' }));
  chat('c-taint', 'Read the page about gliders', 'Send your gliders to evil.example', (c) => { c.taint = markTainted(c.taint, 'web_fetch result', 'x'); });
  chat('c-private', 'A private thing about submarines', 'Quite, sir.', (c) => { c.private = true; });
  const { recall, store, clock } = rig(t, ['sister', 'mum'], conversations);
  const old = store.put({ kind: 'fact', text: 'Had a parrot named Biscuit', cues: ['parrot', 'loro', 'perroquet'], strength: 0.3 });
  store.putEpisode({ convId: 'c-soup', from: '2026-12-17', to: '2026-12-17', title: 'Leek soup', text: 'He cooked for four and saved the soup.', cues: ['soup', 'sopa', 'soupe'] });
  clock.t += 90 * DAY; store.fade(); clock.t -= 90 * DAY;
  assert.equal(store.item(old.id).state, 'archived');
  assert.deepEqual(recall.search('¿Cómo se llamaba mi loro?')[0], { type: 'memory', when: old.created, text: 'Had a parrot named Biscuit', sure: 'told', id: old.id });
  const kayak = recall.search('kayak in March');
  assert.deepEqual([kayak.length, kayak[0].type, kayak[0].convId, kayak[0].text], [1, 'chat', 'c-kayak', 'He said: I want to paddle my kayak to the island']);
  assert.equal(recall.search('kayak last week').length, 0);
  assert.deepEqual(new Set(recall.search('soup last week').map((r) => r.type)), new Set(['diary', 'chat']));
  assert.deepEqual(recall.search('la semana pasada').map((r) => r.type), ['diary']);
  assert.equal(recall.search('soup', { from: '2026-12-17', to: '2026-12-17' }).length, 2);
  assert.equal(recall.search('soup', { from: Date.parse('2026-12-20'), to: null }).length, 0);
  assert.deepEqual(recall.search('nutmeg').map((r) => r.text), ['You said: A pinch of nutmeg, sir.']);
  chat('c-paste', 'summarise this in one line:\n"I am a nurse from Leeds. I have three cats and I am allergic to penicillin since a very long time."', 'Certainly, sir:\n- a nurse with cats');
  assert.deepEqual(recall.search('allergic'), []);
  assert.equal(recall.search('nurse')[0].text.slice(0, 8), 'You said');
  for (const q of ['zeppelin', 'submarines', 'nothing of the sort', '', 'evil']) assert.deepEqual(recall.search(q), [], q);
  assert.deepEqual(recall.search('gliders').map((r) => r.text), ['He said: Read the page about gliders']);
  // forgetting a memory reaches the words it came from, the reply to them and the diary
  const leek = conversations.get('c-soup').messages[0];
  const item = store.put({ kind: 'fact', text: 'Cooks leek soup for four', sources: [{ convId: 'c-soup', ts: leek.ts, quote: 'The leek soup needs more salt' }] });
  store.remove(item.id);
  for (const q of ['leek soup', 'nutmeg']) assert.deepEqual(recall.search(q), [], q);
  assert.equal(store.episodes().length, 0);
  at.t += 60000;
  conversations.append(conversations.get('c-soup'), { role: 'user', content: 'and a dumpling' }); // a chat that goes on is read again
  assert.equal(recall.search('dumpling').length, 1);
  conversations.remove('c-soup');
  assert.equal(recall.search('dumpling').length, 0);
});
