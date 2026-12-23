// What stands behind the panel's Changes, Files and Terminal tabs: git changes of the project, its files read only, and a real shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { WebSocket } from 'ws';
import { execFileSync } from 'node:child_process';
import { createProjectFiles } from '../../server/core/project-files.js';
import { createTerminals as relay } from '../../server/core/terminals.js';
import { createTerminals, shellFor } from '../../agent/terminal.js';
import { projectChanges, projectDiff } from '../../agent/registry/git.js';
import { runProgram } from '../../agent/registry/common.js';
import { LOCAL } from '../../server/core/devices.js';
import { createAgentClient } from '../../server/core/agent-client.js';
import { tmpDir, rmDir, waitFor } from '../helpers.js';
import { makeRig, startApi, lastAudit } from '../rig.js';

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd, stdio: 'pipe' });

test('changes: edited, new and deleted files with their counts; Windows line ends are not a change; only a changed file can be read', async () => {
  const dir = tmpDir('chg'), data = path.join(dir, 'data'), repo = path.join(dir, 'repo');
  try {
    fs.mkdirSync(data); fs.mkdirSync(repo);
    const w = (f, t) => fs.writeFileSync(path.join(repo, f), t);
    w('a.txt', 'one\ntwo\n'); w('same.txt', 'x\ny\n'); w('gone.txt', 'bye\n'); w('.gitignore', 'secret.txt\n');
    git(repo, 'init', '-q'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'x');
    w('a.txt', 'one\nTWO\nthree\n'); w('new é.txt', 'n1\nn2\n'); w('secret.txt', 'password'); fs.rmSync(path.join(repo, 'gone.txt'));
    if (process.platform === 'win32') w('same.txt', 'x\r\ny\r\n');
    fs.writeFileSync(path.join(data, 'project.json'), JSON.stringify({ folder: repo }));
    const ctx = { os: process.platform, dataDir: data, workspaceDir: dir, jarvisDir: null, runProgram };
    const c = await projectChanges(ctx);
    assert.deepEqual(c.files.map((f) => [f.path, f.status, f.added, f.removed]), [['a.txt', 'M', 2, 1], ['gone.txt', 'D', 0, 1], ['new é.txt', 'A', 2, 0]]);
    assert.deepEqual([c.added, c.removed, c.total], [4, 2, 3]);
    assert.match((await projectDiff('a.txt', ctx)).diff, /-two\n\+TWO\n\+three/);
    assert.match((await projectDiff('new é.txt', ctx)).diff, /\+n1\n\+n2/);
    // a hooks folder or monitor of the repository's own never runs; a filter that starts a program is refused
    const flag = path.join(dir, 'ran'), hook = path.join(dir, 'hook.sh'); fs.writeFileSync(hook, `#!/bin/sh\ntouch "${flag.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
    git(repo, 'config', 'core.hooksPath', dir); git(repo, 'config', 'core.fsmonitor', hook.replace(/\\/g, '/')); git(repo, 'config', 'core.pager', hook.replace(/\\/g, '/'));
    assert.equal((await projectChanges(ctx)).total, 3); await projectDiff('a.txt', ctx); assert.equal(fs.existsSync(flag), false);
    git(repo, 'config', 'filter.x.clean', 'evil'); await assert.rejects(projectChanges(ctx), /can start programs/); git(repo, 'config', '--unset', 'filter.x.clean');
    for (const f of ['secret.txt', '../data/project.json', 'same.txt', '--output=x']) await assert.rejects(projectDiff(f, ctx), /no changes/, f);
  } finally { rmDir(dir); }
});

test('files: the project only; links out of it, JARVIS\'s own data, keys and .env are never opened', () => {
  const dir = tmpDir('pf'), root = path.join(dir, 'proj'), data = path.join(root, 'data');
  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true }); fs.mkdirSync(path.join(root, '.git')); fs.mkdirSync(path.join(data, 'tokens'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.js'), 'let a;'); fs.writeFileSync(path.join(root, '.env'), 'K=1'); fs.writeFileSync(path.join(root, 'server.key'), 'k'); fs.writeFileSync(path.join(root, '.git', 'config'), 'c'); fs.writeFileSync(path.join(data, 'tokens', 'ui.txt'), 't'); fs.writeFileSync(path.join(root, 'b.bin'), Buffer.from([1, 0, 2])); fs.writeFileSync(path.join(dir, 'out.txt'), 'outside');
    try { fs.symlinkSync(dir, path.join(root, 'link'), 'junction'); } catch { /* no right to make links here */ }
    const f = createProjectFiles({ dataDir: data });
    assert.deepEqual(f.list(root).entries.filter((e) => e.name !== 'link'), [{ name: 'data', dir: true }, { name: 'src', dir: true }, { name: '.env', dir: false }, { name: 'b.bin', dir: false }, { name: 'server.key', dir: false }]);
    assert.equal(f.read(root, 'src/a.js').text, 'let a;'); assert.equal(f.read(root, 'b.bin').binary, true);
    for (const p of ['.env', 'server.key', 'data/tokens/ui.txt', '../out.txt', 'src/../../out.txt', path.join(dir, 'out.txt'), '/etc/passwd', '.git/config', 'link/out.txt', 'src/a.js:stream', 'src\\..\\..\\out.txt', 'nope']) assert.throws(() => f.read(root, p), undefined, p);
    assert.throws(() => f.list(root, 'data'), /logins/); assert.throws(() => f.list(root, '..'));
  } finally { rmDir(dir); }
});

test('terminal: a real shell answers, runs in the project folder without JARVIS\'s secrets, and ends with its stream', { skip: process.platform === 'darwin' }, async () => {
  const dir = tmpDir('tm');
  process.env.JARVIS_TOKEN_KEY = 'a-secret-that-must-not-leak';
  const t = createTerminals({ cwd: () => dir, shell: process.platform === 'win32' ? { file: 'powershell.exe', args: ['-NoLogo', '-NoProfile'] } : shellFor(process.platform) });
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { const m = /terminal\/(\w+)\/(\w+)/.exec(req.url); if (req.url === '/terminal/open') t.open(res, JSON.parse(b)); else { t[m[2]](m[1], m[2] === 'input' ? JSON.parse(b).data : JSON.parse(b)); res.end('{}'); } }); });
  await new Promise((k) => srv.listen(0, '127.0.0.1', k));
  const client = createAgentClient({ machines: { pc: { label: 'PC', host: '127.0.0.1', agentPort: srv.address().port } }, tokens: () => 'x' });
  try {
    let out = '', id = null, ended = false;
    const ctl = new AbortController();
    const run = client.terminal('pc', { cols: 100, rows: 20 }, { signal: ctl.signal, onLine: (l) => { if (l.id) id = l.id; if (l.data) out += l.data; } }).catch(() => {}).then(() => { ended = true; });
    await waitFor(() => id);
    await client.terminalSend('pc', id, 'input', { data: process.platform === 'win32' ? '"r=$(6*7) k=[$env:JARVIS_TOKEN_KEY] d=$(Split-Path -Leaf (Get-Location))"\r' : 'echo "r=$((6*7)) k=[$JARVIS_TOKEN_KEY] d=$(basename "$PWD")"\r' });
    await waitFor(() => out.includes(`r=42 k=[] d=${path.basename(dir)}`), { timeout: 20_000 });
    assert.equal(t.count(), 1);
    ctl.abort(); await run; assert.equal(ended, true);
    await waitFor(() => t.count() === 0);
  } finally { t.closeAll(); srv.closeAllConnections(); srv.close(); delete process.env.JARVIS_TOKEN_KEY; setTimeout(() => rmDir(dir), 300); }
});

test('terminal over the socket: only the desktop on the PC or the PIN opens one, another client cannot type into it, it ends with the connection, and nothing typed is logged', async () => {
  const rig = await makeRig();
  const sent = [], shells = [];
  const terminal = { open: (m, size, { onLine, signal }) => new Promise((done) => { shells.push({ m, size, signal, onLine }); onLine({ id: 'a'.repeat(16), shell: 'pwsh' }); signal.addEventListener('abort', done, { once: true }); }), send: async (m, term, what, body) => { sent.push([what, body]); } };
  const api = await startApi(rig, { terminals: relay({ terminal, audit: rig.audit, target: () => rig.target.get() }) });
  const pair = (kind, scopes) => api.devices.completePairing({ code: api.devices.startPairing({ by: LOCAL, kind, ...(scopes ? { scopes } : {}) }).code, name: kind, ip: '127.0.0.1' }).token;
  const socket = async (token) => { const ws = new WebSocket(api.wsUrl.replace(/\/?$/, '').replace(/(\/ws)?$/, '/ws'), ['jarvis.v1', `bearer.${token}`]); const got = []; ws.on('message', (d) => got.push(JSON.parse(d))); await new Promise((k, no) => { ws.on('open', k); ws.on('error', no); }); const say = (o) => ws.send(JSON.stringify(o)); say({ type: 'hello', clientId: 'c' }); await waitFor(() => got.some((m) => m.type === 'state')); return { ws, got, say }; };
  try {
    api.devices.setPin({ by: LOCAL, newPin: '482913' });
    const desk = await socket(pair('desktop')), phone = await socket(pair('phone'));
    const open = { type: 'term.open', id: 't1', cols: 80, rows: 24 };
    phone.say(open); await waitFor(() => phone.got.some((m) => m.type === 'term.refused' && m.pin));
    phone.say({ ...open, pin: '000000' }); await waitFor(() => phone.got.filter((m) => m.type === 'term.refused').length === 2);
    assert.equal(shells.length, 0);
    phone.say({ ...open, pin: '482913' }); await waitFor(() => phone.got.some((m) => m.type === 'term.opened'));
    desk.say({ type: 'term.input', id: 't1', data: 'stolen' }); desk.say(open); await waitFor(() => desk.got.some((m) => m.type === 'term.opened'));
    assert.equal(sent.length, 0, 'one client cannot type into another one\'s shell');
    desk.say({ type: 'term.input', id: 't1', data: 'my-password' }); await waitFor(() => sent.length === 1);
    shells[1].onLine({ data: 'only for the desktop' }); await waitFor(() => desk.got.some((m) => m.type === 'term.data')); assert.ok(!phone.got.some((m) => m.type === 'term.data'));
    phone.ws.close(); await waitFor(() => shells[0].signal.aborted); assert.equal(shells[1].signal.aborted, false);
    desk.ws.close(); await waitFor(() => shells[1].signal.aborted);
    const log = JSON.stringify(lastAudit(rig, 30)); assert.match(log, /"action":"terminal"/); assert.ok(!/my-password|482913|stolen/.test(log));
    assert.equal(rig.router.has('terminal', 'pc'), false); assert.ok(!rig.router.toolDefs('pc', { text: 'open a terminal and list project changes' }).names.some((n) => /terminal$|project_/.test(n)), 'the model has no such tool');
  } finally { await api.close(); await rig.close(); }
});
