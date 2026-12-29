// Security fix F4-1: what makes something run on a machine (coding agents, permission answers, terminals) needs the server's own
// signature. Whoever holds only the machine token gets nothing past the agent, and OpenCode never sees the attempt. The first tests run
// the real router, bridge, tasks, agent and OpenCode manager against a fake OpenCode, on Linux as well (os: darwin).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { makeAgentStack } from '../rig-agent.js';
import { testConfig, tmpDir, rmDir, waitFor, request } from '../helpers.js';
import { createAgent } from '../../agent/index.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { generateTokens, loadTokens } from '../../server/core/auth.js';
import { createProofCheck, ensureServerKey, needsProof, wantsProof, privateKeyPath, publicKeyPath, PUBLIC_KEY_NAME } from '../../shared/server-proof.js';
import { runProgram } from '../../agent/registry/common.js';

const os = process.platform === 'linux' ? 'darwin' : null;
const posts = (s) => s.fake.rec.requests.filter((r) => r.method !== 'GET');
const attacker = (s) => (method, route, body, extra = {}) => request(`http://127.0.0.1:${s.cfg.machines.machines.pc.agentPort}${route}`, { method, headers: { authorization: `Bearer ${s.tokens.machines.pc[0]}`, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });

test('F4-1: the machine token alone cannot start a session, send a prompt or answer a permission, and OpenCode never sees the attempt', async () => {
  const s = await makeAgentStack({ os });
  try {
    await s.task(); // the bridge answers only for a running task
    const before = posts(s);
    const id = s.fake.ask({ command: 'make release' });
    await waitFor(() => s.events.some((e) => e.type === 'gate.request'));
    const send = attacker(s);
    const answers = [['/opencode/session', { title: 'x' }], ['/opencode/session/ses_1/prompt_async', { parts: [] }], ['/opencode/session/ses_1/message', { parts: [] }], [`/opencode/permission/${id}/reply`, { reply: 'once' }], [`/opencode/session/ses_1/permissions/${id}`, { response: 'once' }], [`/opencode/permission/${id}/reply`, { reply: 'reject' }]];
    for (const [route, body] of answers) {
      for (const header of [{}, { 'x-jarvis-proof': '' }, { 'x-jarvis-proof': s.tokens.machines.pc[0] }, { 'x-jarvis-proof': `v1.${Date.now()}.${'a'.repeat(32)}.${'A'.repeat(86)}` }]) {
        const r = await send('POST', route, body, header);
        assert.equal(r.status, 403, route);
        assert.match(r.json.error, /signature/);
      }
    }
    assert.deepEqual(posts(s), before, 'nothing reached OpenCode');
    assert.ok(s.fake.pending.has(id), 'the permission still waits');
    // the same permission, answered by the person through the bridge
    const req = s.events.find((e) => e.type === 'gate.request').request;
    assert.deepEqual([req.tier, req.args.command], ['T2', 'make release']);
    await s.gate.reply(req.id, 'approve', 'ui');
    await waitFor(() => s.fake.rec.replies.length === 1);
    assert.deepEqual(s.fake.rec.replies, [{ id, answer: 'once', variant: 'new' }]);
    const line = s.audit.tail(20).find((e) => e.action === 'opencode_permission_reply');
    assert.deepEqual([line.outcome, line.args.id, line.args.answer], ['started', id, 'once']);
  } finally { await s.close(); }
});

test('F4-1: in Auto the bridge\'s own answers still arrive, on both reply routes; an edit inside the workspace and a file outside are told apart', async () => {
  for (const variant of ['new', 'old']) {
    const s = await makeAgentStack({ os, mode: 'auto', variant });
    try {
      await s.task();
      s.fake.ask({ command: 'git status' });
      s.fake.ask({ permission: 'edit', patterns: ['src/app.js'] });
      await waitFor(() => s.fake.rec.replies.length === 2);
      assert.ok(s.fake.rec.replies.every((r) => r.variant === variant && r.answer === 'once'));
      assert.equal(s.events.filter((e) => e.type === 'gate.request').length, 0);
      s.fake.ask({ command: 'rm -rf build' });
      const req = (await waitFor(() => s.events.find((e) => e.type === 'gate.request'))).request;
      assert.equal(req.tier, 'T3');
      await s.gate.reply(req.id, 'deny', 'ui');
      await waitFor(() => s.fake.rec.replies.length === 3);
      assert.equal(s.fake.rec.replies[2].answer, 'reject');
    } finally { await s.close(); }
  }
});

test('F1-4 and F4-1: a whole coding task through the signed path: snapshot, session, prompt, files, abort, each on record first', async () => {
  const s = await makeAgentStack({ os });
  try {
    const repo = path.join(s.wsDir, 'proj');
    fs.mkdirSync(repo);
    const git = (...a) => runProgram({ file: 'git', args: ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a] });
    await git('init'); fs.writeFileSync(path.join(repo, 'a.txt'), '1'); await git('add', '.');
    assert.equal((await git('commit', '-m', 'init')).code, 0);
    const start = (prompt, workspace) => s.router.invoke({ name: 'agent_task', args: { prompt, ...(workspace ? { workspace } : {}) } }, { target: 'pc', source: 'user', convId: 'c1' });
    s.conversations.ensure('c1');
    const { taskId } = (await start('add a file', 'proj')).data;
    await waitFor(() => s.fake.rec.prompts.length === 1);
    assert.match(s.fake.rec.prompts[0].body.parts[0].text, /^Work in the subfolder "proj" of the workspace\.\n\nadd a file$/);
    assert.equal(s.tasks.get(taskId).snapshot, true);
    const second = (await start('second')).data.taskId;
    assert.equal(s.tasks.get(second).state, 'queued');
    fs.writeFileSync(path.join(repo, 'new.txt'), 'x');
    s.fake.finish(s.fake.rec.prompts[0].session, 'Added new.txt.');
    await waitFor(() => s.tasks.get(taskId).state === 'done');
    assert.deepEqual(s.tasks.get(taskId).files.map((f) => f.path), ['new.txt']);
    const mine = () => s.audit.tail(50).filter((e) => e.taskId === taskId && e.component === 'agent-tasks').map((e) => `${e.action} ${e.outcome}`);
    assert.deepEqual(mine(), ['git_snapshot started', 'opencode_session started', 'opencode_prompt started', 'agent_task done']);
    assert.match(s.conversations.get('c1').messages.find((m) => m.role === 'system').content, /Added new\.txt\./);
    await waitFor(() => s.fake.rec.prompts.length === 2);
    assert.equal(await s.tasks.abort(second), true);
    assert.equal(s.fake.rec.aborts.length, 1);
    assert.equal(s.audit.verify().ok, true);
  } finally { await s.close(); }
});

test('F4-1: a machine without the server key, or with another one, refuses the task and says what to do; nothing reaches OpenCode', async () => {
  const s = await makeAgentStack({ os });
  try {
    const failed = async () => { const { taskId } = (await s.router.invoke({ name: 'agent_task', args: { prompt: 'x' } }, { target: 'pc', source: 'user' })).data; await waitFor(() => s.tasks.get(taskId).state === 'failed'); return s.tasks.get(taskId).error; };
    const pub = publicKeyPath(s.cfg.dataDir);
    const right = fs.readFileSync(pub);
    fs.rmSync(pub);
    assert.match(await failed(), /no server key .*restart JARVIS on the PC/);
    fs.writeFileSync(pub, 'not a key');
    assert.match(await failed(), /no server key/);
    fs.writeFileSync(pub, crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }));
    assert.match(await failed(), /does not fit the server key/);
    // the answer to a permission: the waiting task ends with the same words instead of hanging
    fs.writeFileSync(pub, right); // a key that arrives later counts at once, without a restart
    const { taskId } = (await s.router.invoke({ name: 'agent_task', args: { prompt: 'y' } }, { target: 'pc', source: 'user' })).data;
    await waitFor(() => s.fake.rec.prompts.length === 1);
    fs.rmSync(pub);
    s.fake.ask({ sessionID: s.fake.rec.prompts[0].session, command: 'make x' });
    const req = (await waitFor(() => s.events.find((e) => e.type === 'gate.request'))).request;
    await s.gate.reply(req.id, 'approve', 'ui');
    await waitFor(() => s.tasks.get(taskId).state === 'failed');
    assert.match(s.tasks.get(taskId).error, /approval did not reach the coding agent.*no server key/);
    assert.equal(s.fake.rec.replies.length, 0);
  } finally { await s.close(); }
});

test('F1-4: when the audit log cannot be written, an approval becomes a refusal', async () => {
  const s = await makeAgentStack({ os });
  try {
    await s.task();
    s.fake.ask({ command: 'make x' });
    const req = (await waitFor(() => s.events.find((e) => e.type === 'gate.request'))).request;
    const append = s.audit.append;
    s.audit.append = async (e) => { if (e.action === 'opencode_permission_reply') throw new Error('disk full'); return append(e); };
    await s.gate.reply(req.id, 'approve', 'ui');
    await waitFor(() => s.fake.rec.replies.length === 1);
    assert.equal(s.fake.rec.replies[0].answer, 'reject');
  } finally { await s.close(); }
});

// The agent's door by itself, with sidecars that only note what reaches them.
async function door() {
  const t = testConfig();
  generateTokens(t.cfg);
  const key = ensureServerKey(t.cfg.dataDir);
  const tokens = loadTokens(t.cfg);
  const seen = [];
  const log = [];
  const sidecar = { status: () => ({}), proxy: (req, res, sub, body) => { if (body) { seen.push(`${sub} ${JSON.stringify(body)}`); return res.end('ok'); } const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => { seen.push(`${sub} ${Buffer.concat(c)}`); res.end('ok'); }); return undefined; } };
  const terminals = { open: async (res) => { seen.push('terminal'); res.end('shell'); }, input: () => { seen.push('input'); return true; }, resize: () => true, closeAll() {} };
  const agent = createAgent({ cfg: t.cfg, machineId: 'pc', registry: createRegistry({ cfg: t.cfg, machineId: 'pc' }), tokens, terminals, sidecars: { opencode: sidecar, claude: sidecar }, log: (l) => log.push(l) });
  const { port } = await agent.listen(0, '127.0.0.1');
  // raw: the path goes out exactly as written, dot segments too
  const send = (method, route, text, proof) => new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { authorization: `Bearer ${tokens.machines.pc[0]}`, ...(proof ? { 'x-jarvis-proof': proof } : {}) } }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => ok({ status: res.statusCode, text: Buffer.concat(c).toString() })); });
    req.on('error', no); req.end(text);
  });
  return { t, key, tokens, seen, log, send, port, close: async () => { await agent.close(); t.cleanup(); } };
}

test('F4-1: terminals and Claude Code runs need the signature too (they could read the key or answer for the person); odd spellings of the path do not help', async () => {
  const d = await door();
  try {
    const term = `/terminal/${'a'.repeat(16)}/input`;
    for (const route of ['/terminal/open', term, `/terminal/${'a'.repeat(16)}/resize`, '/claude/run', '/claude/abort', '/x/../terminal/open', '//h/terminal/open', '/./terminal/open', '/terminal/open?x=1', `http://127.0.0.1:${d.port}/terminal/open`]) {
      assert.ok([403, 404].includes((await d.send('POST', route, '{}')).status), route);
    }
    assert.deepEqual(d.seen, []);
    for (const route of ['/terminal/open', term, '/claude/run']) assert.equal((await d.send('POST', route, '{"a":1}', d.key.sign('pc', 'POST', route, '{"a":1}'))).status, 200, route);
    assert.deepEqual(d.seen, ['terminal', 'input', '/run {"a":1}'], 'the body arrives whole after the check');
    // reading stays open to the token: it starts nothing
    assert.equal((await d.send('GET', '/claude/status')).status, 200);
    assert.equal(JSON.parse((await d.send('GET', '/health')).text).serverKey, d.key.fingerprint);
    assert.ok(d.log.some((l) => /refused an unproven POST/.test(l)));
    assert.ok(!d.log.some((l) => l.includes(d.tokens.machines.pc[0]) || /PRIVATE/.test(l)), 'no secret in the log');
  } finally { await d.close(); }
});

test('F4-1: a signature counts once, soon, and only for the machine, method, path and body it was made for', async () => {
  const d = await door();
  try {
    const route = '/opencode/permission/p1/reply';
    const body = '{"reply":"once"}';
    const good = d.key.sign('pc', 'POST', route, body);
    assert.equal((await d.send('POST', route, '{"reply":"reject"}', good)).status, 403, 'another body');
    assert.equal((await d.send('POST', '/opencode/permission/p2/reply', body, good)).status, 403, 'another permission');
    assert.equal((await d.send('POST', route, body, d.key.sign('mac', 'POST', route, body))).status, 403, 'another machine');
    assert.equal((await d.send('POST', route, body, d.key.sign('pc', 'GET', route, body))).status, 403, 'another method');
    assert.deepEqual(d.seen, []);
    assert.equal((await d.send('POST', route, body, good)).status, 200);
    const again = await d.send('POST', route, body, good);
    assert.deepEqual([again.status, /already used/.test(again.text)], [403, true]);
    assert.equal((await d.send('POST', route, '{"reply":"always"}', d.key.sign('pc', 'POST', route, '{"reply":"always"}'))).status, 403, 'the server itself may not say always');
    assert.deepEqual(d.seen, ['/permission/p1/reply {"reply":"once"}']);
    // time: 119 seconds apart is fine, more is not, in both directions
    let now = 1_800_000_000_000;
    const dir = d.t.cfg.dataDir;
    const { sign } = ensureServerKey(dir, { now: () => now });
    const c = createProofCheck({ dataDir: dir, machine: 'mac', now: () => now });
    const at = (ms) => { const p = sign('mac', 'POST', '/terminal/open', 'b'); now += ms; const r = c.check(p, 'POST', '/terminal/open', 'b'); now -= ms; return r; };
    assert.equal(at(119_000), null);
    assert.equal(at(-119_000), null);
    assert.match(at(121_000), /clocks .*121 seconds/);
    assert.match(at(-121_000), /clocks/);
    // a number is remembered for as long as its time would still be accepted
    const p = sign('mac', 'POST', '/terminal/open', 'b');
    assert.equal(c.check(p, 'POST', '/terminal/open', 'b'), null);
    for (const ms of [1000, 118_000, 1000, 1000]) { now += ms; c.check(sign('mac', 'POST', '/x', ''), 'POST', '/x', ''); assert.ok(c.check(p, 'POST', '/terminal/open', 'b')); }
  } finally { await d.close(); }
  for (const [m, r, yes] of [['POST', '/opencode/session', true], ['POST', '/claude/run', true], ['POST', '/terminal/open', true], ['GET', '/opencode/doc', false], ['POST', '/action/set_volume', false], ['POST', '/browser/click', false]]) assert.equal(needsProof(m, r), yes, r);
});

test('F4-1: the private half never leaves the PC: private file, kept between starts, not in the bundle; the public half comes with an update and replaces an old one', async () => {
  const { buildMacBundle } = await import('../../scripts/make-mac-bundle.js');
  const { applyBundle } = await import('../../scripts/update.js');
  const data = tmpDir('key'); const out = tmpDir('kb'); const mac = tmpDir('kmac');
  try {
    const a = ensureServerKey(data);
    assert.equal(a.made, true);
    if (process.platform !== 'win32') assert.equal(fs.statSync(privateKeyPath(data)).mode & 0o077, 0);
    fs.rmSync(publicKeyPath(data));
    const again = ensureServerKey(data);
    assert.deepEqual([again.made, again.publicPem], [false, a.publicPem], 'the same key; a lost public half is made again');
    const secret = fs.readFileSync(privateKeyPath(data), 'utf8').split('\n')[1];
    const b = await buildMacBundle({ outDir: out, serverKey: a.publicPem });
    assert.deepEqual(b.files.filter((f) => f.startsWith('data/')), [PUBLIC_KEY_NAME]);
    for (const f of b.files) assert.ok(!fs.readFileSync(path.join(b.stage, f)).includes(secret), f);
    applyBundle(fs.readFileSync(b.zip), mac);
    const onMac = createProofCheck({ dataDir: path.join(mac, 'data'), machine: 'mac' });
    assert.equal(onMac.fingerprint(), a.fingerprint);
    // a new key: the old signature stops counting once the update has brought the new public half; tokens there are left alone
    fs.writeFileSync(path.join(mac, 'data', 'tokens', 'mac.token'), 'MINE');
    const fresh = ensureServerKey(data, { rotate: true });
    assert.notEqual(fresh.fingerprint, a.fingerprint);
    assert.match(onMac.check(fresh.sign('mac', 'POST', '/claude/run', ''), 'POST', '/claude/run', ''), /node scripts\/update\.js/);
    const c = await buildMacBundle({ outDir: out, serverKey: fresh.publicPem });
    assert.deepEqual(applyBundle(fs.readFileSync(c.zip), mac).written, [PUBLIC_KEY_NAME]);
    assert.equal(onMac.check(fresh.sign('mac', 'POST', '/claude/run', ''), 'POST', '/claude/run', ''), null);
    assert.ok(onMac.check(a.sign('mac', 'POST', '/claude/run', ''), 'POST', '/claude/run', ''));
    assert.equal(fs.readFileSync(path.join(mac, 'data', 'tokens', 'mac.token'), 'utf8'), 'MINE');
    fs.writeFileSync(privateKeyPath(data), 'broken');
    assert.throws(() => ensureServerKey(data), /--rotate server-key/);
  } finally { rmDir(data); rmDir(out); rmDir(mac); }
});

test('F4-1: actions and the browser need the signature as well, once the machine has the server key; one without it still works as before', async () => {
  const s = await makeAgentStack({ os });
  try {
    const send = attacker(s);
    const uptime = () => s.router.invoke({ name: 'uptime', args: {} }, { target: 'pc', source: 'user' });
    for (const [route, body] of [['/action/uptime', { args: {} }], ['/action/write_file', { args: { path: 'x.txt', content: 'x' } }]]) {
      const r = await send('POST', route, body);
      assert.equal(r.status, 403, route);
    }
    assert.ok(!fs.existsSync(path.join(s.wsDir, 'x.txt')));
    assert.ok(wantsProof('POST', '/browser/navigate') && !wantsProof('GET', '/browser/view_state'));
    assert.equal((await uptime()).ok, true, 'the server itself is let in');
    fs.rmSync(publicKeyPath(s.cfg.dataDir));
    assert.equal((await send('POST', '/action/uptime', { args: {} })).status, 200);
    assert.equal((await uptime()).ok, true);
  } finally { await s.close(); }
});
