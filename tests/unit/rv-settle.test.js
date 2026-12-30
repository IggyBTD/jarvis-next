// From the review of 2026-12-29 (docs/decisions.md, RV).
// One chat that keeps failing must not stop the learning from the others, or the night.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createKeeper } from '../../server/memory/settle.js';
import { createStore } from '../../server/memory/store.js';
import { createConversations } from '../../server/core/conversations.js';
import { createBus } from '../../server/core/event-bus.js';
import { createQueue } from '../../server/core/llm-queue.js';

const MIN = 60_000;

test('a chat the model always fails on goes to the back and waits longer each time', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rv-settle-'));
  const c = { at: Date.parse('2026-12-02T09:00:00Z'), bad: 0, good: 0 };
  const now = () => new Date(c.at);
  const conversations = createConversations({ dir: path.join(dir, 'conversations'), now });
  const store = createStore({ dataDir: dir, now });
  const llm = {
    listModels: async () => ({ active: 'm', models: [{ key: 'm', loaded: true }] }),
    async chat({ messages }) {
      const data = messages[1].content;
      if (data.includes('BROKEN')) { c.bad += 1; throw new Error('400'); }
      if (data.includes('harbour')) c.good += 1;
      return { content: '{}' };
    },
  };
  const bus = createBus();
  const keeper = createKeeper({ llm, queue: createQueue(), conversations, store, bus, timezone: 'UTC', now, log: () => {} });
  t.after(() => { keeper.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  for (const [id, text] of [['c-bad', 'I keep a BROKEN thing in my garage'], ['c-good', 'I work at the harbour every summer']]) {
    c.at += MIN;
    conversations.addUser(conversations.ensure(id), { text });
  }
  keeper.start();
  for (let i = 0; i < 24 * 60; i++) { c.at += MIN; await keeper.tick(); } // a day and a night
  assert.ok(c.good > 0 && store.cursor('c-good') === 1, 'the other chat is learned from');
  assert.equal(store.cursor('c-bad'), 0, 'nothing is given up on: it is tried again later');
  assert.ok(c.bad > 1 && c.bad < 15, `tried ${c.bad} times`);
  assert.ok(store.meta().sleptOn, 'and the night came');
});
