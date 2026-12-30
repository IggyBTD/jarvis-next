// From the review of 2026-12-29 (docs/decisions.md, RV).
// A process id kept in a file can belong to any program after a restart: it is only stopped when its command line says it is ours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { tmpDir, rmDir, waitFor } from '../helpers.js';
import { freshen } from '../../scripts/launch-app.js';
import { ROOT } from '../../server/core/config.js';

const SLEEP = 'setTimeout(() => {}, 30_000);';
const running = (child) => child.exitCode === null && child.signalCode === null;

// A folder that looks like JARVIS to freshen(): code changed after the server wrote its pid.
function project(pid) {
  const root = tmpDir('rv-pid');
  for (const d of ['data', 'server']) fs.mkdirSync(path.join(root, d));
  fs.writeFileSync(path.join(root, 'server', 'index.js'), SLEEP);
  const file = path.join(root, 'data', 'server.pid');
  fs.writeFileSync(file, String(pid));
  fs.utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  return root;
}
const start = async (args, cwd) => { const c = spawn(process.execPath, args, { cwd, stdio: 'ignore' }); await new Promise((ok) => c.once('spawn', ok)); return c; };

test('freshen: a stale pid that is now another program is left alone', async (t) => {
  const other = tmpDir('rv-other');
  fs.mkdirSync(path.join(other, 'server'));
  fs.writeFileSync(path.join(other, 'server', 'index.js'), SLEEP);
  const strangers = [await start(['-e', SLEEP], other), await start([path.join(other, 'server', 'index.js')], other)];
  t.after(() => { strangers.forEach((c) => c.kill()); rmDir(other); });
  for (const stranger of strangers) {
    const root = project(stranger.pid);
    await freshen({ root, probe: async () => false });
    await new Promise((ok) => setTimeout(ok, 200));
    assert.ok(running(stranger), 'another program is still running');
    rmDir(root);
  }
});

test('freshen: the older server is stopped, however its path was written', async (t) => {
  for (const full of [true, false]) {
    const root = project(0);
    const server = await start([full ? path.join(root, 'server', 'index.js') : path.join('server', 'index.js')], root);
    t.after(() => { server.kill(); rmDir(root); });
    const file = path.join(root, 'data', 'server.pid');
    fs.writeFileSync(file, String(server.pid));
    fs.utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    await freshen({ root, probe: async () => false });
    await waitFor(() => !running(server));
  }
});
