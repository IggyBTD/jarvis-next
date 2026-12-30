// From the review of 2026-12-29 (docs/decisions.md, RV).
// What the agent starts: a free port is said to be free, the Mac's media keys do not type letters, paths reach Windows programs
// in one piece, and the small faults around running, stopping and clearing up. The Windows and Mac commands are only checked as
// built: they cannot be run here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { testConfig, tmpDir } from '../helpers.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { runProgram } from '../../agent/registry/common.js';
import { createTerminals } from '../../agent/terminal.js';
import { createClaudeManager } from '../../agent/sidecars/claude-manager.js';

const root = fs.realpathSync(tmpDir('roots'));
const t = testConfig((f) => { f['files.json'].roots = { win32: [root], darwin: [root] }; for (const a of f['actions.json'].actions) a.enabled = true; });
after(() => t.cleanup());
let ran = [];
let answer = { code: 0, stdout: '', stderr: '' };
const make = (os) => createRegistry({ cfg: t.cfg, machineId: os === 'win32' ? 'pc' : 'mac', os, scriptsDir: path.join(root, 'scripts'), runProgram: async (spec) => { ran.push(spec); return answer; } });
const win = make('win32'), mac = make('darwin');
const ex = async (r, name, args = {}) => { ran = []; return r.execute(name, { args }); };
const script = () => ran[0].args.at(-1);

test('Windows: nothing listening is a free port, and an empty list is empty', async () => {
  answer = { code: 0, stdout: '\r\n', stderr: '' };
  const r = await ex(win, 'port_in_use', { port: 5173 });
  assert.deepEqual(r.data, { inUse: false, connections: [] });
  assert.match(script(), /; exit 0$/, 'the cmdlet leaves exit code 1 when it finds nothing');
  assert.deepEqual((await ex(win, 'list_windows')).data, []);
});

test('Mac: the media keys are sent as media keys, not as the letters y, t and 1', async () => {
  answer = { code: 0, stdout: '', stderr: '' };
  for (const [name, key] of [['media_play_pause', 16], ['media_next', 17], ['media_previous', 18]]) {
    assert.equal((await ex(mac, name)).ok, true);
    assert.doesNotMatch(script(), /key code/, name);
    assert.deepEqual(ran[0].args.slice(0, 2), ['-l', 'JavaScript']);
    assert.match(script(), new RegExp(`\\(${key} << 16\\)`), name);
  }
});

test('Mac: both loops of the brightness keys stand inside one tell block', async () => {
  await ex(mac, 'set_brightness', { level: 50 });
  assert.equal(script(), 'tell application "System Events"\nrepeat 16 times\nkey code 145\nend repeat\nrepeat 8 times\nkey code 144\nend repeat\nend tell');
});

test('Windows: a folder with a space is one argument, and one that would be read as a command is refused', async () => {
  answer = { code: 0, stdout: 'ok', stderr: '' };
  for (const d of ['School work', 'a&calc', 'a;b', 'a^b', 'a%PATH%']) fs.mkdirSync(path.join(root, d), { recursive: true });
  for (const name of ['open_editor_at', 'open_terminal_at']) {
    assert.equal((await ex(win, name, { path: path.join(root, 'School work') })).ok, true);
    assert.match(script(), /\('"' \+ \$env:JARVIS_A_path \+ '"'\)|\('"' \+ \$env:JARVIS_A_path \+ '"'\)\)/, name);
    for (const d of ['a&calc', 'a;b', 'a^b', 'a%PATH%']) {
      const r = await ex(win, name, { path: path.join(root, d) });
      assert.equal(r.ok, false, `${name} ${d}`);
      assert.equal(ran.length, 0);
    }
  }
});

test('Windows: Explorer gets the quotes around the path only, and sleep does not hibernate', async () => {
  answer = { code: 0, stdout: 'ok', stderr: '' };
  fs.writeFileSync(path.join(root, 'a b.txt'), 'x');
  await ex(win, 'reveal_in_file_manager', { path: path.join(root, 'a b.txt') });
  assert.match(script(), /'\/select,"' \+ \$env:JARVIS_A_path \+ '"'/);
  await ex(win, 'sleep');
  assert.match(script(), /SetSuspendState\('Suspend'/);
});

test('Mac: a named AppleScript is run only as it was pinned', async () => {
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  const body = 'return 1\n';
  fs.writeFileSync(path.join(root, 'scripts', 'one.applescript'), body);
  t.cfg.scripts.scripts.push({ name: 'one', file: 'one.applescript', platform: 'darwin', params: { type: 'object', properties: {} }, sha256: crypto.createHash('sha256').update(body).digest('hex') });
  assert.equal((await ex(mac, 'run_applescript_named', { name: 'one' })).ok, true);
  fs.writeFileSync(path.join(root, 'scripts', 'one.applescript'), 'do shell script "rm -rf x"\n');
  const r = await ex(mac, 'run_applescript_named', { name: 'one' });
  assert.equal(r.ok, false);
  assert.equal(ran.length, 0);
});

test('a program that prints too much is not said to have timed out', async () => {
  const r = await runProgram({ file: process.execPath, args: ['-e', 'process.stdout.write("x".repeat(5e6))'] });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stderr, /timed out/);
  assert.match(r.stderr, /more than/);
});

test('clear_temp_files leaves a folder that something was written in lately, and counts what is in the others', async () => {
  const scratch = tmpDir('scratch-tmp'), old = new Date(Date.now() - 3 * 86_400_000);
  for (const d of ['used', 'stale']) { fs.mkdirSync(path.join(scratch, d, 'in'), { recursive: true }); fs.writeFileSync(path.join(scratch, d, 'in', 'f'), Buffer.alloc(2 * 1024 * 1024)); }
  for (const p of ['used/in', 'used', 'stale/in/f', 'stale/in', 'stale']) fs.utimesSync(path.join(scratch, p), old, old);
  win.ctx.tmpDir = scratch;
  const r = await ex(win, 'clear_temp_files', { dryRun: false });
  assert.deepEqual([r.data.items, r.data.megabytes], [1, 2]);
  assert.equal(fs.existsSync(path.join(scratch, 'used')), true);
  assert.equal(fs.existsSync(path.join(scratch, 'stale')), false);
});

const reply = () => Object.assign(new EventEmitter(), { destroyed: false, out: [], writableEnded: false, writeHead(s) { this.status = s; }, write(x) { this.out.push(x); return true; }, end(x) { if (x) this.out.push(x); this.writableEnded = true; } });

test('a terminal whose caller left while it was loading leaves no shell, and waiting ones count', async () => {
  let spawned = 0, killed = 0, go;
  const loaded = new Promise((ok) => { go = ok; });
  const pty = { spawn: () => { spawned += 1; return { kill() { killed += 1; }, onData() {}, onExit() {}, pause() {}, resume() {} }; } };
  const terms = createTerminals({ cwd: () => root, load: () => loaded, shell: { file: 'sh', args: [] } });
  const all = Array.from({ length: 9 }, reply);
  const opening = all.map((res) => terms.open(res));
  all[0].destroyed = true; all[0].emit('close');
  go(pty);
  await Promise.all(opening);
  assert.equal(all[8].status, 429, 'the ninth is refused also while the others are still loading');
  assert.equal(terms.count(), 7);
  assert.equal(spawned - killed, 7);
});

test('Windows: Stop ends the whole tree of a Claude run, not claude alone', async () => {
  const calls = [];
  const child = () => Object.assign(new EventEmitter(), { pid: 4321, kill() { calls.push('kill'); }, stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { on() {}, end() {} } });
  const m = createClaudeManager({ workspaceDir: root, command: 'claude', platform: 'win32', spawnFn: (file, args) => { calls.push([file, args]); return child(); } });
  const post = (url, body) => new Promise((ok) => { const req = new EventEmitter(); req.method = 'POST'; const res = reply(); res.end = ok; m.proxy(req, res, url); req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
  await post('/run', { runId: 'r1', prompt: 'x', mode: 'plan' });
  calls.length = 0;
  await post('/abort', { runId: 'r1' });
  assert.deepEqual(calls[0], ['taskkill', ['/PID', '4321', '/T', '/F']]);
});
