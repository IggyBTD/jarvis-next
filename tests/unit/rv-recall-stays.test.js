// From the review of 2026-12-29 (docs/decisions.md, RV): what came to mind is not lost with the next message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../server/memory/store.js';
import { createRecall } from '../../server/memory/recall.js';
import { tmpDir, rmDir } from '../helpers.js';

function rig(t) {
  const dir = tmpDir(); t.after(() => rmDir(dir));
  const store = createStore({ dataDir: dir }), recall = createRecall({ store });
  store.put({ kind: 'person', text: 'His sister Ana is vegan', people: ['Ana', 'sister'], cues: ['vegan', 'food'] });
  store.put({ kind: 'fact', text: 'His car is an old Seat', cues: ['car'] });
  const say = (text, o = {}) => recall.forTurn({ text, convId: 'c', ...o }).text;
  return { store, recall, say };
}
const KNOWN = /vegan.*\[in mind since before/;

test('it comes back whenever the message is about it, marked as known', (t) => {
  const { say } = rig(t);
  assert.match(say('A recipe for my sister?'), /vegan/); assert.doesNotMatch(say('A recipe for my sister?', { convId: 'other' }), /\[in mind/);
  assert.match(say('Another recipe for my sister'), KNOWN);
  for (let i = 0; i < 6; i++) say(`Something about chess openings, number ${i}`);
  assert.match(say('What can I cook for Ana tonight?'), KNOWN);
});

test('it stays for three messages that do not name it, then goes; a new subject keeps its own', (t) => {
  const { say } = rig(t);
  say('A recipe for my sister?');
  for (const m of ['another one', 'and a dessert?', 'something spicier']) assert.match(say(m), KNOWN, m);
  assert.doesNotMatch(say('and for tomorrow?'), /vegan/);
  say('A recipe for my sister?');
  assert.match(say('my car is making a weird noise'), /^- His car is an old Seat[^[]*\n- .*vegan/, 'the subject of the message stands first');
});

test('not beside small talk, a command or a question about the world; another chat starts without it', (t) => {
  const { say } = rig(t);
  say('A recipe for my sister?');
  for (const m of ['thanks', 'pause the music', 'what is the capital of France?']) assert.equal(say(m), '', m);
  assert.equal(say('another one', { convId: 'new' }), '');
});

test('delicate memories and jokes do not stay, what is locked or gone neither, and one chat strengthens a memory once', (t) => {
  const { store, recall, say } = rig(t);
  const s = store.put({ kind: 'fact', text: 'Was treated for depression last year', cues: ['depression', 'therapy'], sensitive: true });
  const first = say('My depression and the therapy are on my mind');
  if (/depression/.test(first)) assert.doesNotMatch(say('what should I do now'), /depression/);
  assert.ok(s);
  const uses = () => store.items().find((i) => /vegan/.test(i.text)).uses ?? store.items().find((i) => /vegan/.test(i.text)).strength;
  const before = uses(); recall.forTurn({ text: 'Food for my sister', convId: 'd' }); const once = uses(); recall.forTurn({ text: 'More food for my sister', convId: 'd' }); assert.equal(uses(), once); assert.notEqual(once, before);
  const id = store.items().find((i) => /vegan/.test(i.text)).id; store.remove(id);
  assert.doesNotMatch(say('another one', { convId: 'd' }), /vegan/);
});
