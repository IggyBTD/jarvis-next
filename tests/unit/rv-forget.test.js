// From the review of 2026-12-29 (docs/decisions.md, RV).
// A memory made only of common words has no subject words: forgetting or merging it must not take everything with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../server/memory/store.js';
import { registerMemoryTools } from '../../server/memory/tools.js';
import { createSleep } from '../../server/memory/sleep.js';

function rig(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rv-forget-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return createStore({ dataDir });
}
const at = (n) => `2026-12-01T10:0${n}:00.000Z`;
const TEXT = 'Likes to walk home from school';

test('forgetting it takes only what tells of it, on disk and in the chat', (t) => {
  const store = rig(t);
  const { id } = store.put({ kind: 'fact', text: TEXT, sources: [{ convId: 'c-1', ts: at(0), quote: 'I like to walk home' }] });
  const entry = (text) => store.putEpisode({ convId: 'c-1', from: at(0), to: at(9), title: 'Talk', text }).id;
  const other = entry('He booked a flight to Oslo.'), tells = entry(`He said he likes to walk home from school.`);
  const tools = {};
  registerMemoryTools({ register: (x) => { tools[x.name] = x.handler; } }, { mind: { store, recall: {}, refresh() {} }, conversations: null });
  const messages = [[0, 'I like to walk home'], [1, 'Book me a flight to Oslo'], [2, 'Forget that thing about school']].map(([n, content]) => ({ role: 'user', ts: at(n), content }));
  tools.forget({ note: id }, { conversation: { id: 'c-1', messages } });
  assert.deepEqual(store.episodes().map((e) => e.id), [other], tells);
  assert.ok(!store.forgottenHas({ sources: [{ convId: 'c-1', ts: at(1) }] }), 'the flight is still there');
  assert.ok(store.forgottenHas({ sources: [{ convId: 'c-1', ts: at(2) }] }));
});

test('the night does not let another note swallow it', async (t) => {
  const store = rig(t);
  const put = (text, cues) => store.put({ kind: 'fact', text, cues }).id;
  const ids = [put('Plays tennis near the river', ['walk', 'tennis', 'river']), put(TEXT, ['walk', 'tennis', 'river'])];
  const night = createSleep({ store, ask: async (p) => (p.system.includes('NEW') ? { number: 1, relation: 'same' } : {}), timezone: 'UTC', now: () => Date.now(), log: () => {}, learning: () => true });
  await night.sleep();
  assert.ok(store.item(ids[1]), 'it says something the other does not');
});
