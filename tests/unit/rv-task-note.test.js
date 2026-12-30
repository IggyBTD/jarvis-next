// From the review of 2026-12-29 (docs/decisions.md, RV).
// A coding task that ends while its chat is being answered waits with its note until that turn is over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentTasks } from '../../server/core/agent-tasks.js';
import { createConversations } from '../../server/core/conversations.js';
import { createBus } from '../../server/core/event-bus.js';
import { tmpDir, rmDir, waitFor } from '../helpers.js';

test('the note lands after the turn, not between a call and its result, and is reported then', async () => {
  const dir = tmpDir('rv-note');
  const bus = createBus();
  const conversations = createConversations({ dir });
  const noted = [];
  let busy = false;
  const tasks = createAgentTasks({
    router: { tasks: { snapshot: async () => null, runClaude: async () => ({ status: 200, json: {} }), abortClaude: async () => ({}) } },
    backend: { get: () => 'claude' },
    bus, audit: { append: async () => {} }, conversations, dataDir: dir, taskTimeoutMs: 60_000,
    busy: () => busy, onNote: (convId, note) => noted.push([convId, note]),
  });
  try {
    const conv = conversations.ensure('main');
    conversations.append(conv, { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'x', arguments: '{}' } }] });
    const { taskId } = tasks.start({ prompt: 'tidy up' }, { target: 'pc', convId: 'main' });
    await new Promise((ok) => setTimeout(ok, 20));
    busy = true;
    await tasks.abort(taskId);
    await waitFor(() => tasks.get(taskId).state === 'aborted');
    assert.equal(conv.messages.length, 1, 'nothing is written into the running turn');
    assert.deepEqual(noted, []);
    conversations.append(conv, { role: 'tool', tool_call_id: 'c1', name: 'x', content: 'ok' });
    conversations.append(conv, { role: 'assistant', content: 'the answer' });
    busy = false;
    bus.publish('chat.state', { convId: 'main', running: false });
    assert.match(conv.messages.at(-1).content, /^Agent task .* on pc aborted/);
    assert.equal(noted.length, 1);
    assert.equal(noted[0][1], conv.messages.at(-1).content);
    assert.equal(conv.taint.tainted, true);
  } finally { rmDir(dir); }
});
