// Stop pressed while a coding task is still starting (independent scan, round 2): nothing more is asked of the coding agent, and a session or
// run that was made in the meantime is stopped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentTasks } from '../../server/core/agent-tasks.js';
import { agentOps } from '../../server/core/tool-router.js';
import { tmpDir, rmDir, waitFor } from '../helpers.js';

function rig(engine, holdAt) {
  const dir = tmpDir();
  const calls = [];
  let release;
  const held = new Promise((r) => { release = r; });
  const answer = async (name, value) => { calls.push(name); if (name === holdAt) await held; return value; };
  const doc = { paths: { '/session/{id}/prompt_async': { post: {} } } };
  const caps = {
    opencode: (method, sub) => answer(`${method} ${sub}`, { status: 200, json: sub === '/doc' ? doc : { id: 's1' } }),
    claude: (method, sub) => answer(`${method} ${sub}`, { status: 200, json: {} }),
    call: (name) => answer(name, { ok: true, data: { snapshot: true, files: [] } }),
  };
  const audit = { append: async () => {} };
  const tasks = createAgentTasks({ router: agentOps({ capabilities: () => caps, audit }), bus: { publish() {} }, audit, conversations: null, dataDir: dir, taskTimeoutMs: 60_000, modes: { get: () => 'auto' }, backend: { get: () => engine } });
  return { tasks, calls, release, close: () => rmDir(dir) };
}
const settle = () => new Promise((r) => { setTimeout(r, 60); });

for (const [engine, holdAt, never, then] of [
  ['local', 'GET /doc', ['POST /session'], []],
  ['local', 'git_snapshot', ['POST /session'], []],
  ['local', 'POST /session', ['POST /session/s1/prompt_async'], ['POST /session/s1/abort']],
  ['local', 'POST /session/s1/prompt_async', [], ['POST /session/s1/abort']],
  ['claude', 'git_snapshot', ['POST /run'], []],
  ['claude', 'POST /run', [], ['POST /abort']],
]) {
  test(`stop while ${engine} waits for ${holdAt}`, async () => {
    const r = rig(engine, holdAt);
    try {
      const { taskId } = r.tasks.start({ prompt: 'do it' }, { target: 'pc', convId: null });
      await waitFor(() => r.calls.includes(holdAt));
      assert.equal(await r.tasks.abort(taskId), true);
      const before = r.calls.length;
      r.release();
      await settle();
      for (const c of never) assert.ok(!r.calls.includes(c), `${c} was not asked for`);
      for (const c of then) assert.ok(r.calls.slice(before).includes(c), `${c} after it came through`);
      assert.equal(r.tasks.get(taskId).state, 'aborted');
    } finally { r.close(); }
  });
}
