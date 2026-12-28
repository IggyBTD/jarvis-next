// Security fix F1-4: the chokepoint holds by construction. Raw agent access is not handed out, and the static check catches what
// it used to miss.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scan } from '../../scripts/check-chokepoint.js';
import { tmpDir, rmDir, testConfig } from '../helpers.js';
import { createToolRouter, agentOps } from '../../server/core/tool-router.js';
import { createPolicy } from '../../server/core/policy.js';
import { ROOT } from '../../server/core/config.js';

const planted = (files) => {
  const root = tmpDir('chk');
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
  return root;
};

test('F1-4: the check fails for a new file that reaches an agent through router.capabilities()', () => {
  const root = planted({ 'server/api/new-route.js': "export const go = (router) => router.capabilities('pc').call('kill_process', { pid: 1 });\n" });
  try { assert.ok(scan(root).some((p) => /new-route\.js.*capabilities/.test(p)), scan(root).join('\n')); } finally { rmDir(root); }
});

test('F1-4: the check sees shell options, Function(, code hidden after a string with //, and scripts/', () => {
  const root = planted({
    'server/a.js': "import { spawn } from 'x'; spawn('cmd', [], { shell: 'cmd.exe' });\n",
    'server/b.js': "const shell = true; spawnLike('x', [], { shell });\n",
    'server/c.js': "const f = Function('return 1');\n",
    'server/d.js': "const u = \"a//b\"; eval(u);\n",
    'scripts/e.js': "import cp from 'node:child_process'; cp.exec('dir');\n",
    'server/ok.js': '// a comment that says never exec( anything, and never shell: true\nexport const fine = 1;\n',
  });
  try {
    const found = scan(root).join('\n');
    for (const f of ['server/a.js', 'server/b.js', 'server/c.js', 'server/d.js', 'scripts/e.js']) assert.match(found, new RegExp(f.replace('.', '\\.')), f);
    assert.doesNotMatch(found, /ok\.js/, 'a comment alone is not a finding');
  } finally { rmDir(root); }
  assert.deepEqual(scan(ROOT), [], 'the repository itself passes');
});

test('F1-4: the raw handles are private to tool-router.js: any way to take them out of the router fails the check, there and in the three files that had them', () => {
  const tries = ["router.capabilities('pc').browser('GET', '/state');", 'const c = router.capabilities;', "router?.capabilities?.('pc');", "router['capabilities']('pc');", 'const { invoke, capabilities } = router;', 'const { capabilities: raw } = router;', "router\n  .capabilities('pc');"];
  for (const file of ['server/index.js', 'server/core/agent-tasks.js', 'server/core/opencode-bridge.js', 'server/core/new.js']) {
    for (const code of tries) {
      const root = planted({ [file]: `${code}\n` });
      try { assert.ok(scan(root).some((p) => p.startsWith(file) && /capabilities/.test(p)), `${file}: ${code}`); } finally { rmDir(root); }
    }
  }
  const fine = planted({ 'server/core/tool-router.js': "function capabilities(t) { return t; } capabilities('pc');\n", 'server/core/llm.js': 'export const see = (m) => !!m.capabilities?.vision;\n' });
  try { assert.deepEqual(scan(fine), []); } finally { rmDir(fine); }
  const key = planted({ 'agent/x.js': "import { ensureServerKey } from '../shared/server-proof.js';\n", 'server/core/y.js': "read('server-key.pem');\n" });
  try { assert.equal(scan(key).filter((p) => /signing key/.test(p)).length, 2); } finally { rmDir(key); }
});

test('F1-4: the router gives out no raw handle; no narrow call reaches an ordinary action or a route of the caller\'s choice', async () => {
  const t = testConfig();
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push(`${o.method} ${new URL(url).pathname}`); return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 }); };
  let seen = null;
  const router = createToolRouter({ cfg: t.cfg, policy: createPolicy(t.cfg.policy), gate: { requestApproval: async () => ({ approved: false }), setExecutor() {} }, audit: { append: async () => {} }, tokens: () => 'x'.repeat(64), fetchImpl });
  try {
    assert.equal(router.capabilities, undefined);
    assert.equal((await router.tasks.changes('pc', { path: '.', taskId: 'x' })).ok, true);
    // a session id is part of the path: it cannot lead to another route
    await assert.rejects(router.tasks.prompt('pc', { sessionID: 's/../../pty', text: 'x' }));
    await assert.rejects(router.tasks.abortSession('pc', { sessionID: 's/shell?' }));
    assert.deepEqual(calls, ['POST /action/git_changes']);
    // the handler of a tool gets no raw handle: a browser tool the model's own browser, any other tool nothing
    router.register({ name: 'peek', category: 'x', tier: 'T0', description: '', params: { type: 'object', properties: {} }, handler: (_a, ctx) => { seen = Object.keys(ctx.caps); return {}; } });
    await router.invoke({ name: 'peek', args: {} }, { target: 'pc', source: 'user' });
    assert.deepEqual(seen, []);
    router.register({ name: 'browser_peek', category: 'browser', tier: 'T0', description: '', params: { type: 'object', properties: {} }, handler: async (_a, ctx) => { seen = Object.keys(ctx.caps); await ctx.caps.browser('POST', '/view_click', {}); return {}; } });
    const r = await router.invoke({ name: 'browser_peek', args: {} }, { target: 'pc', source: 'user' });
    assert.deepEqual([seen, r.ok], [['browser'], false]);
    assert.match(r.error, /not for tools/);
  } finally { t.cleanup(); }
});

// The audit line of a call that changes something is written, and awaited, before the agent is asked.
const opsWith = ({ fail = false } = {}) => {
  const order = [];
  const lines = [];
  const answer = (what) => async (...a) => { order.push(`${what} ${a.slice(0, 2).filter((x) => typeof x === 'string').join(' ')}`); return { status: 200, ok: true, json: { status: 'ok' }, data: {} }; };
  const audit = { head: () => ({ count: 3, hash: 'h' }), append: async (e) => { await new Promise((r) => setTimeout(r, 5)); if (fail) throw new Error('disk full'); order.push(`audit ${e.action} ${e.outcome}`); lines.push(e); } };
  return { order, lines, ops: agentOps({ audit, capabilities: () => ({ opencode: answer('opencode'), claude: answer('claude'), browser: answer('browser'), call: answer('call'), browserStream: answer('stream') }) }) };
};
const permission = { id: 'p1', sessionID: 's' };
const routes = { permissionReply: 'new' };

test('F1-4: what changes something is on record before it is sent; reads and polled calls write no line; typed text is never in it', async () => {
  const { order, lines, ops } = opsWith();
  for (const [run, line] of [
    [() => ops.tasks.snapshot('pc', { path: '.', taskId: 't' }), 'audit git_snapshot started'], [() => ops.tasks.createSession('pc', { title: 'x', taskId: 't' }), 'audit opencode_session started'],
    [() => ops.tasks.prompt('pc', { sessionID: 's', text: 'secret plan', taskId: 't' }), 'audit opencode_prompt started'], [() => ops.tasks.runClaude('pc', { taskId: 't', prompt: 'x', mode: 'auto' }), 'audit claude_run started'],
    [() => ops.bridge.reply('pc', { routes, permission, answer: 'once' }), 'audit opencode_permission_reply started'], [() => ops.bridge.reply('pc', { routes, permission, answer: 'reject' }), 'audit opencode_permission_reply started'],
    [() => ops.view.act('pc', 'click', { x: 1 }), 'audit view_click sent'], [() => ops.view.act('pc', 'type', { text: 'my-secret' }), 'audit view_type sent'], [() => ops.anchors.store('mac'), 'audit audit_anchor started'],
  ]) { order.length = 0; await run(); assert.equal(order.length, 2, order.join()); assert.equal(order[0], line); assert.ok(!JSON.stringify(lines).includes('secret')); }
  order.length = 0;
  await ops.project.reveal('pc');
  assert.deepEqual(order, ['audit project_reveal started', 'call project_reveal', 'audit project_reveal ok']);
  order.length = 0;
  await ops.view.state('pc'); await ops.view.screenshot('pc'); await ops.view.site('pc'); await ops.view.stream('pc', {}); await ops.view.act('pc', 'input', { text: 'a' }); await ops.view.act('pc', 'scroll', {});
  await ops.bridge.doc('pc'); await ops.bridge.pending('pc'); await ops.bridge.resolvePaths('pc', []); await ops.tasks.doc('pc'); await ops.tasks.changes('pc', {}); await ops.project.changes('pc'); await ops.anchors.read('mac');
  assert.ok(!order.some((l) => l.startsWith('audit')), order.join());
  assert.equal((await ops.view.act('pc', '__proto__', {})).status, 'refused');
  for (const bad of ['always', '', undefined]) await assert.rejects(ops.bridge.reply('pc', { routes, permission, answer: bad }), /only once or reject/);
});

test('F1-4: no line, no action: with a log that cannot be written nothing is started or approved; stopping and refusing still work', async () => {
  const { order, ops } = opsWith({ fail: true });
  for (const run of [() => ops.tasks.snapshot('pc', {}), () => ops.tasks.createSession('pc', { title: 'x' }), () => ops.tasks.prompt('pc', { sessionID: 's', text: 'x' }), () => ops.tasks.runClaude('pc', { prompt: 'x' }), () => ops.bridge.reply('pc', { routes, permission, answer: 'once' }), () => ops.project.reveal('pc'), () => ops.anchors.store('mac')]) await assert.rejects(run(), /audit log could not be written/);
  assert.match((await ops.view.act('pc', 'click', {})).reason, /audit log could not be written/);
  assert.deepEqual(order, []);
  await ops.tasks.abortSession('pc', { sessionID: 's' });
  await ops.tasks.abortClaude('pc', { taskId: 't' });
  await ops.bridge.reply('pc', { routes, permission, answer: 'reject' });
  assert.deepEqual(order, ['opencode POST /session/s/abort', 'claude POST /abort', 'opencode POST /permission/p1/reply']);
});
