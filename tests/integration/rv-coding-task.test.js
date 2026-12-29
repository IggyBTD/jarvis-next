// From the review of 2026-12-29 (docs/decisions.md, RV): a coding task that is said to be stopped is stopped, sessions JARVIS did not start get
// no permission, and a request too long to pass on whole is answered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentTasks } from '../../server/core/agent-tasks.js';
import { shortPermission, parsePermission } from '../../shared/opencode-routes.js';
import { makeAgentStack } from '../rig-agent.js';
import { tmpDir, rmDir, waitFor } from '../helpers.js';

const start = async (s, prompt) => (await s.router.invoke({ name: 'agent_task', args: { prompt } }, { target: 'pc', source: 'user' })).data.taskId;
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('a permission answered behind JARVIS stops the session itself, drops the queue, and gets no further yes', async () => {
  const s = await makeAgentStack({ mode: 'auto' });
  try {
    const sid = await s.task();
    const queued = await start(s, 'next');
    s.bridge.onEvent('pc', { sidecar: 'opencode', type: 'permission.replied', properties: { requestID: 'per_foreign', reply: 'always' } });
    await waitFor(() => s.tasks.list().every((t) => t.state === 'failed'));
    assert.deepEqual(s.fake.rec.aborts, [sid]);
    assert.match(s.tasks.get(queued).error, /outside JARVIS/);
    const id = s.fake.ask({ sessionID: sid, command: 'git status' }); // it was still busy
    await waitFor(() => s.fake.rec.replies.some((r) => r.id === id));
    assert.equal(s.fake.rec.replies.find((r) => r.id === id).answer, 'reject');
    assert.equal(s.events.filter((e) => e.type === 'gate.request').length, 0);
  } finally { await s.close(); }
});

test('only sessions of a running task get a permission: a foreign one is refused and logged, a sub-agent of the task is not', async () => {
  const s = await makeAgentStack({ mode: 'accept-edits' });
  try {
    const sid = await s.task();
    const answer = async (sessionID, command = 'git status') => { const id = s.fake.ask({ sessionID, command }); await waitFor(() => s.fake.rec.replies.some((r) => r.id === id)); return s.fake.rec.replies.find((r) => r.id === id).answer; };
    assert.equal(await answer('ses_foreign'), 'reject');
    assert.ok(s.audit.tail(20).some((e) => e.component === 'opencode-bridge' && e.decision === 'deny' && /no running task/.test(e.reason)));
    s.bridge.onEvent('pc', { sidecar: 'opencode', type: 'session.created', properties: { info: { id: 'ses_child', parentID: sid } } });
    s.bridge.onEvent('pc', { sidecar: 'opencode', type: 'session.created', properties: { info: { id: 'ses_grandchild', parentID: 'ses_child' } } });
    assert.equal(await answer('ses_grandchild'), 'once');
    await s.tasks.abort(s.tasks.list().at(-1).taskId);
    assert.equal(await answer(sid), 'reject');
    assert.equal(await answer('ses_child'), 'reject');
  } finally { await s.close(); }
});

function twoEngines({ hold = null, pauseMs } = {}) {
  const dir = tmpDir(), calls = [];
  let engine = 'claude';
  const router = { tasks: {
    doc: async () => ({ status: 200, json: { paths: { '/session/{id}/prompt_async': {} } } }), snapshot: async () => null, changes: async () => null,
    createSession: async () => ({ status: 200, json: { id: 'ses_1' } }), prompt: async (_t, a) => { calls.push(`prompt ${a.text}`); return { status: 204 }; }, abortSession: async () => { calls.push('abort opencode'); if (hold) await hold; },
    runClaude: async () => { calls.push('run claude'); return { status: 200 }; }, abortClaude: async () => { calls.push('abort claude'); if (hold) await hold; },
  } };
  const tasks = createAgentTasks({ router, bus: { publish() {} }, audit: { append: async () => {} }, conversations: null, dataDir: dir, taskTimeoutMs: 60_000, haltMs: 150, pauseMs, backend: { get: () => engine } });
  return { tasks, calls, use: (e) => { engine = e; }, run: (prompt) => tasks.start({ prompt }, { target: 'pc' }).taskId, close: () => rmDir(dir) };
}

test('OpenCode going down does not touch a Claude Code task or the ones that wait', async () => {
  const r = twoEngines();
  try {
    const claude = r.run('a');
    await waitFor(() => r.calls.includes('run claude'));
    r.use('local');
    const waiting = r.run('b');
    await r.tasks.failRunning('pc', 'OpenCode restarted');
    assert.deepEqual([r.tasks.get(claude).state, r.tasks.get(waiting).state], ['running', 'queued']);
    assert.ok(!r.calls.includes('abort claude'));
  } finally { r.close(); }
});

test('OpenCode restarts: the running task ends, the waiting one starts on the new one and is not ended by the late word of the restart', async () => {
  const s = await makeAgentStack({ mode: 'auto' });
  try {
    await s.task('one');
    const running = s.tasks.list().at(-1).taskId, waiting = await start(s, 'two');
    s.spawnFn.made[0].emit('exit', 1, null);
    await waitFor(() => s.tasks.get(running).state === 'failed');
    assert.equal(s.tasks.get(waiting).state, 'queued', 'it is not thrown at a program that is down');
    await waitFor(() => s.fake.rec.prompts.length === 2);
    await waitFor(() => s.manager.status().running); await pause(100);
    assert.equal(s.tasks.get(waiting).state, 'running');
  } finally { await s.close(); }
});

test('OpenCode does not come back: the waiting task is not kept for ever', async () => {
  const r = twoEngines({ pauseMs: 80 });
  r.use('local');
  try {
    r.run('one'); await waitFor(() => r.calls.includes('prompt one'));
    const waiting = r.run('two');
    await r.tasks.failRunning('pc', 'gone', { down: true });
    assert.equal(r.tasks.get(waiting).state, 'queued');
    await waitFor(() => r.tasks.get(waiting).state === 'running');
  } finally { r.close(); }
});

test('the next task starts only after the stopped one was told to stop; its last words do not make it "done"; a dead computer does not keep it open', async () => {
  let release;
  const r = twoEngines({ hold: new Promise((ok) => { release = ok; }) });
  r.use('local');
  try {
    const first = r.run('one'), second = r.run('two');
    await waitFor(() => r.calls.includes('prompt one'));
    const ending = r.tasks.failRunning('pc', 'why');
    await waitFor(() => r.calls.includes('abort opencode'));
    assert.equal(r.tasks.bySession('pc', 'ses_1'), undefined);
    r.tasks.onEvent('pc', { type: 'session.idle', properties: { sessionID: 'ses_1' } });
    await pause(20);
    assert.ok(!r.calls.includes('prompt two'));
    assert.equal(r.tasks.get(first).state, 'running');
    await ending; // haltMs passed, the abort never answered
    assert.deepEqual([r.tasks.get(first).state, r.tasks.get(first).error], ['failed', 'why']);
    await waitFor(() => r.calls.includes('prompt two'));
    assert.equal(r.tasks.get(second).state, 'running');
  } finally { release(); r.close(); }
});

test('an edit with a long diff is asked about like any other; what cannot be shown is refused, and never left without an answer', async () => {
  const long = shortPermission({ id: 'p', sessionID: 's', permission: 'edit', patterns: ['src/a.js'], metadata: { filepath: 'src/a.js', diff: 'x'.repeat(200_000) } }, 64_000);
  assert.deepEqual([parsePermission(long).patterns, parsePermission(long).metadata, parsePermission(long).oversize], [['src/a.js'], { filepath: 'src/a.js' }, false]);
  const s = await makeAgentStack({ mode: 'auto' });
  try {
    const sessionID = await s.task();
    const edit = s.fake.ask({ sessionID, permission: 'edit', patterns: ['src/a.js'], metadata: { filepath: 'src/a.js', diff: 'x'.repeat(200_000) } });
    const command = s.fake.ask({ sessionID, command: `echo ${'y'.repeat(70_000)}` });
    await waitFor(() => s.fake.rec.replies.length === 2);
    const answers = Object.fromEntries(s.fake.rec.replies.map((r) => [r.id, r.answer]));
    assert.deepEqual([answers[edit], answers[command]], ['once', 'reject']);
  } finally { await s.close(); }
});
