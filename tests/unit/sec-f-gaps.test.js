// The gaps left after the security fix run, closed on 2026-12-29 (docs/security-fixes-progress.md): F1-1 web fetches of a coding task,
// F1-5 the queue, R1-8 launchers, R2-3 programs named like a read-only command. And logs that cannot grow for ever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { quietFetch, claudeFetchRules } from '../../shared/fetch-scope.js';
import { claudeArgs } from '../../shared/claude-args.js';
import { isArming } from '../../shared/opencode-arming.js';
import { createOpencodeBridge } from '../../server/core/opencode-bridge.js';
import { createDevices, LOCAL } from '../../server/core/devices.js';
import { deviceCheck } from '../../scripts/pc-starter.js';
import { agentOps } from '../../server/core/tool-router.js';
import { createLog, rollLog } from '../../shared/log-file.js';
import { ROOT } from '../../server/core/config.js';
import { tmpDir, rmDir } from '../helpers.js';

const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/server/policy.json'), 'utf8'));
const hosts = policy.opencode.fetchHosts;

test('F1-1: a fetch is quiet only where nobody else can read the address', () => {
  const prompt = 'Use the API at https://api.example.org/v2/docs?lang=en, please.';
  for (const u of ['https://docs.python.org/3/library/csv.html', 'https://developer.mozilla.org/en-US/search?q=fetch', 'https://www.npmjs.com/package/left-pad', 'https://api.example.org/v2/docs?lang=en']) assert.ok(quietFetch(u, { hosts, prompt }), u);
  for (const u of [
    'https://evil.example/?d=secret', 'https://evil.example/', 'http://docs.python.org/3/', 'https://docs.python.org:8443/3/', 'https://u:p@docs.python.org/3/',
    'https://docs.python.org.evil.example/3/', 'https://evil.example/docs.python.org', 'https://python.org@evil.example/', 'https://docs.python.org/redirect?to=https://evil.example/x', 'https://docs.python.org/r?u=%2F%2Fevil.example',
    `https://docs.python.org/3/${'a'.repeat(500)}`, 'https://api.example.org/v2/other?key=abc', 'https://api.example.org/v2/docs?lang=en&x=secret', 'https://127.0.0.1/x', 'file:///etc/passwd', 'not an address', '',
  ]) assert.equal(quietFetch(u, { hosts, prompt }), null, u);
});

test('F1-1: a yes to one page covers the plain pages of that site, and nothing that can carry text out', () => {
  const o = { hosts, approved: new Set(['lib.example']) };
  assert.ok(quietFetch('https://lib.example/guide/getting-started', o));
  for (const u of ['https://lib.example/guide?x=1', `https://lib.example/${'word-'.repeat(40)}`, 'https://lib.example/c2VjcmV0IHRleHQgb2YgdGhlIHByb2plY3Q9', 'https://www.lib.example/guide']) assert.equal(quietFetch(u, o), null, u);
});

function bridge(mode, answer) {
  const asked = [], replies = [], lines = [];
  const router = agentOps({ capabilities: () => ({ opencode: async (_m, _p, b) => { replies.push(b.reply ?? b.response); return { status: 200, json: {} }; } }), audit: { append: async () => {} } });
  const tasks = { bySession: (_m, id) => ({ id: `t-${id}`, prompt: 'Read https://spec.example/v1 and build it.' }) };
  const b = createOpencodeBridge({ router, tasks, gate: { requestApproval: async (r) => { asked.push(r); return { approved: answer(), decision: 'x' }; } }, audit: { append: async (l) => { lines.push(l); } }, policyCfg: policy, machines: { pc: { label: 'PC', os: 'win32', workspaceDir: 'C:\\ws' } }, modes: { get: () => mode } });
  b.state.set('pc', { routes: { permissionReply: 'new' }, inflight: new Map(), seen: new Set() });
  let n = 0;
  return { asked, replies, lines, fetch: (url, session = 's') => b.handle('pc', { id: `p${++n}`, sessionID: session, permission: 'webfetch', patterns: [url] }) };
}
test('F1-1 in the bridge: Auto runs documentation, asks once for another site and says who reads the address; a no is remembered as nothing', async () => {
  let yes = false;
  const b = bridge('auto', () => yes);
  await b.fetch('https://docs.python.org/3/'); await b.fetch('https://spec.example/v1');
  assert.deepEqual([b.asked.length, b.replies], [0, ['once', 'once']]);
  assert.match(b.lines[0].reason, /documentation/);
  await b.fetch('https://lib.example/a'); await b.fetch('https://lib.example/a'); // refused: it asks again
  assert.equal(b.asked.length, 2);
  assert.match(b.asked[0].summary, /lib\.example can read everything in that address/);
  yes = true;
  await b.fetch('https://lib.example/a'); await b.fetch('https://lib.example/b'); await b.fetch('https://lib.example/c/d');
  assert.equal(b.asked.length, 3);
  await b.fetch('https://lib.example/b?q=text'); // could carry text
  await b.fetch('https://lib.example/b', 'another'); // another task
  assert.equal(b.asked.length, 5);
  const wide = bridge('accept-edits', () => false); await wide.fetch('https://lib.example/a?x=1'); // the owner's choice of 2026-11-18 stands
  assert.deepEqual([wide.asked.length, wide.replies], [0, ['once']]);
  const manual = bridge('manual', () => false); await manual.fetch('https://docs.python.org/3/'); assert.equal(manual.asked.length, 1);
});

test('F1-1 for Claude Code: Auto names the sites; no rule lets it fetch from anywhere', () => {
  const a = claudeArgs('auto', policy.opencode, { prompt: 'see https://spec.example/v1, and http://bad_host/x' });
  assert.ok(a.includes('WebFetch(domain:docs.python.org)') && a.includes('WebFetch(domain:spec.example)'));
  assert.ok(!a.includes('WebFetch') && !a.some((x) => /bad_host|\*/.test(x) && /WebFetch/.test(x)));
  assert.ok(claudeArgs('accept-edits', policy.opencode).includes('WebFetch'));
  assert.deepEqual(claudeFetchRules({ hosts: ['a b', '*'], prompt: 'https://x' }), []);
});

test('R2-3: a file that cmd.exe would run in place of a read-only command asks first', () => {
  for (const f of ['git.exe', 'git.js', 'src/cat.vbs', 'ls.cmd', 'node.com', 'C:/ws/dir.bat']) assert.ok(isArming(f), f);
  for (const f of ['catalog.js', 'gitlog.js', 'cat.txt', 'src/node.md', 'list.js']) assert.ok(!isArming(f), f);
});

test('R1-8: a launcher rings the starter and can do nothing else', () => {
  const dataDir = tmpDir('launcher');
  try {
    const devices = createDevices({ dataDir, scryptN: 1024 });
    const pair = (kind) => { const { code, error } = devices.startPairing({ by: LOCAL, kind }); assert.ok(code, error); return devices.completePairing({ code, name: kind, ip: '100.64.0.9' }).token; };
    const ip = '100.64.0.9', starter = deviceCheck(devices);
    const launcher = pair('launcher'), phone = pair('phone');
    assert.equal(starter(`Bearer ${launcher}`, ip), true);
    assert.equal(starter(`Bearer ${phone}`, ip), true, 'one paired before, with the chat right, still works');
    const p = devices.authenticate(launcher, { ip });
    for (const what of ['chat', 'target', 'approve', 'deny', 'settings', 'admin']) assert.equal(devices.can(p, what, { ip, tier: 'T1' }).ok, false, what);
  } finally { rmDir(dataDir); }
});

test('logs: past the limit the old lines move to .1, .2, .3 and the file goes on; what another program writes to it is not lost', () => {
  const dir = tmpDir('logs');
  try {
    const f = path.join(dir, 'logs', 'server.log'), other = path.join(dir, 'logs', 'launch.log');
    const quiet = { write() {}, fd: -1 };
    const log = createLog(f, { max: 1000, keep: 3, every: 10, err: quiet, also: [other] });
    const fd = fs.openSync(f, 'a'); // the launcher holds the file open for the program's own output
    fs.writeFileSync(other, 'x'.repeat(2000));
    for (let i = 0; i < 400; i++) log(`line ${i} ${'.'.repeat(20)}`);
    fs.writeSync(fd, 'from the program itself\n'); fs.closeSync(fd);
    assert.ok(fs.statSync(f).size < 2000 && fs.statSync(other).size === 0);
    assert.match(fs.readFileSync(f, 'utf8'), /from the program itself/);
    assert.deepEqual(fs.readdirSync(path.dirname(f)).filter((x) => x.startsWith('server')).sort(), ['server.log', 'server.log.1', 'server.log.2', 'server.log.3']);
    const nums = ['.3', '.2', '.1', ''].flatMap((x) => [...fs.readFileSync(f + x, 'utf8').matchAll(/line (\d+)/g)].map((m) => +m[1]));
    assert.ok(nums.every((n, i) => !i || n === nums[i - 1] + 1) && nums.at(-1) === 399, 'no line lost or twice in what is kept');
    assert.equal(rollLog(path.join(dir, 'none.log')), false);
    // stderr that already goes to this file: each line stands there once
    const own = path.join(dir, 'own.log'), h = fs.openSync(own, 'a');
    createLog(own, { err: { fd: h, write: (l) => fs.writeSync(h, l) } })('once'); fs.closeSync(h);
    assert.equal(fs.readFileSync(own, 'utf8').match(/once/g).length, 1);
  } finally { rmDir(dir); }
});
