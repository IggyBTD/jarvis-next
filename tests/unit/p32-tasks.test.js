// The model's task list: what is accepted, that it never asks or taints, and that the saved chat keeps steps and numbers for the app only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTasks, cleanTitle, longJob } from '../../shared/tasks.js';
import { fit } from '../../server/core/conversations.js';
import { taintOf, askWhenTainted } from '../../server/core/taint.js';
import { makeRig } from '../rig.js';
import { registerTaskList } from '../../server/core/task-list.js';

test('statuses small models write are understood; a list that makes no sense is refused', () => {
  assert.deepEqual(parseTasks(['a', { text: 'b', status: 'in_progress' }, { task: 'c', status: 'Completed' }]).tasks.map((t) => t.status), ['todo', 'doing', 'done']);
  for (const bad of ['x', [{ text: '' }], [{ text: 'a', status: 'maybe' }], [{ text: 'a', status: 'doing' }, { text: 'b', status: 'doing' }], Array(31).fill('a')]) assert.ok(parseTasks(bad).error);
  assert.equal(cleanTitle('  two\n lines '), 'two lines');
});

test('the list is shown for a long, hard job only', () => {
  const n = (k) => Array(k).fill({ text: 'a', status: 'todo' });
  for (const [tasks, actions, shown] of [[5, 0, true], [30, 0, true], [3, 3, false], [4, 7, false], [3, 8, true], [2, 40, false], [0, 40, false]]) assert.equal(longJob(n(tasks), actions), shown, `${tasks} tasks, ${actions} actions`);
  assert.equal(longJob([...n(4), { text: 'Tell the user where it is' }]), false, 'the answer is no task');
  assert.equal(longJob(undefined, 40), false);
});

test('set_tasks runs without asking, is audited, and does not taint', async () => {
  const r = await makeRig();
  try {
    registerTaskList(r.router);
    assert.ok(r.router.toolDefs('pc', { text: 'hello' }).names.includes('set_tasks'));
    const ok = await r.router.invoke({ name: 'set_tasks', args: { tasks: [{ text: 'one', status: 'done' }, { text: 'two', status: 'doing' }] } }, { target: 'pc', source: 'user', tainted: true });
    assert.deepEqual(ok.data, { kept: true, done: 1, of: 2 });
    assert.equal(taintOf('set_tasks', ok), null);
    assert.equal(askWhenTainted('set_tasks', { tasks: [{ text: 'a' }] }), null);
    const bad = await r.router.invoke({ name: 'set_tasks', args: { tasks: [{ text: 'one', status: 'later' }] } }, { target: 'pc', source: 'user' });
    assert.equal(bad.ok, false);
  } finally { await r.close(); }
});

test('the numbers under a reply never reach the model, and a reopened chat gets its steps', async () => {
  assert.deepEqual(fit([{ role: 'user', content: 'a', ts: 'x' }, { role: 'assistant', content: 'b', ts: 'x', stats: { tools: 1 } }], 9999), [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]);
  const r = await makeRig();
  try {
    const c = r.conversations.create('c-steps');
    r.conversations.append(c, { role: 'user', content: 'go' });
    r.conversations.append(c, { role: 'assistant', content: '', target: 'pc', tool_calls: [{ id: '1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'a.txt', text: 'x'.repeat(9000) }) } }] });
    r.conversations.append(c, { role: 'tool', tool_call_id: '1', name: 'write_file', content: `[PC] write_file finished:\n${'y'.repeat(9000)}`, target: 'pc' });
    r.conversations.append(c, { role: 'assistant', content: 'done', target: 'pc', stats: { tools: 1 } });
    const t = r.conversations.transcript(c);
    assert.deepEqual(t.map((m) => m.role), ['user', 'assistant', 'tool', 'assistant']);
    assert.equal(t[1].tool_calls[0].function.arguments.path, 'a.txt');
    assert.equal(t[2].result.state, 'ok');
    assert.ok(t[3].ts && t[3].stats.tools === 1);
    assert.ok(JSON.stringify(t).length < 3000, 'long arguments and results are cut');
  } finally { await r.close(); }
});
