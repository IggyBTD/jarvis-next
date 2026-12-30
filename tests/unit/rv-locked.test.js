// From the review of 2026-12-29 (docs/decisions.md, RV).
// A locked window gets what is true of the person, not what is coming up or what was said between them (C-06).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMind } from '../../server/memory/index.js';
import { createQueue } from '../../server/core/llm-queue.js';

test('the block that is always in mind has no upcoming events for a locked window', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-rv-locked-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const mind = createMind({ dataDir, llm: {}, queue: createQueue(), conversations: { list: () => [] } });
  const put = (kind, text, o = {}) => mind.store.put({ kind, text, ...o }).id;
  const job = put('fact', 'Works as a baker'), trip = put('thread', 'Flies to Lisbon on Friday', { at: '2027-01-01' }), own = put('own', 'Advised against the flat share');
  put('own', 'Disagreed about the loan', { by: 'user' });
  mind.store.setStory([
    { part: 'who', text: 'He is a baker.', from: [job] },
    { part: 'now', text: 'He flies to Lisbon on Friday.', from: [trip] },
    { part: 'us', text: 'You told him not to share the flat.', from: [own] },
    { part: 'who', text: 'Lisbon matters to him.', from: [job, trip] },
  ]);
  const conv = { id: 'c-1', messages: [] };
  const open = mind.prompt(conv);
  assert.match(open, /Lisbon on Friday/);
  const shut = mind.prompt(conv, { locked: true });
  assert.match(shut, /He is a baker/);
  assert.doesNotMatch(shut, /Lisbon|flat|loan/);
  assert.equal(mind.prompt(conv, { locked: true }), shut, 'the same text every turn');
  assert.equal(mind.prompt(conv), open);
});
