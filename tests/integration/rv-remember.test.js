// From the review of 2026-12-29 (docs/decisions.md, RV).
// The model keeps nothing by its own accord when learning is off, in a private chat or after it was forgotten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from '../rig.js';
import { registerMemoryTools } from '../../server/memory/tools.js';

test('remember keeps to the switches unless he asks to remember', async (t) => {
  const r = await makeRig({ memory: true });
  t.after(() => r.close());
  const tools = {};
  registerMemoryTools({ register: (x) => { tools[x.name] = x.handler; } }, { mind: r.mind, conversations: r.conversations });
  const { store } = r.mind;
  let n = 0;
  const remember = (said, args, o = {}) => tools.remember(args, { conversation: { id: `c-${n += 1}`, private: false, messages: [{ role: 'user', ts: '2026-12-02T10:00:00Z', content: said }], ...o } });
  const gone = store.put({ kind: 'fact', text: 'Plays the oboe', by: 'user' });
  store.remove(gone.id);
  assert.ok(remember('What music suits tonight?', { text: 'Plays the oboe' }).error, 'forgotten');
  assert.ok(remember('My ex rang again', { text: 'His ex rang again' }, { private: true }).error, 'private');
  store.setSettings({ learn: false });
  assert.ok(remember('I ride to work', { text: 'Rides to work' }).error, 'learning off');
  assert.ok(remember('Do you remember what I told you?', { text: 'Rides to work' }).error, 'a question is no request');
  assert.equal(store.items().length, 0);
  assert.equal(remember('Remember that I play the oboe', { text: 'Plays the oboe' }).saved, true);
  assert.equal(remember('Apunta que tengo un gato', { text: 'Has a cat' }, { private: true }).saved, true);
  assert.equal(remember("N'oublie pas que je nage", { text: 'Swims' }).saved, true);
  assert.ok(remember('Remember this', { text: `Takes the train, ${'and the bus on other days, '.repeat(12)}except Sundays` }).error, 'never cut');
  // a phrase he is explaining right now is his teaching it
  const chat = [{ role: 'user', ts: '1', content: 'lock me in' }, { role: 'assistant', ts: '2', content: 'And what shall that be?' }, { role: 'user', ts: '3', content: 'open Spotify and play jazz noir' }];
  assert.equal(tools.remember({ phrase: 'lock me in', text: 'open Spotify and play jazz noir' }, { conversation: { id: 'c-p', messages: chat } }).saved, true);
});
