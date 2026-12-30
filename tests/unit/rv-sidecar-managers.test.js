// From the review of 2026-12-29 (docs/decisions.md, RV).
// A browser service that comes up late is noticed, a restart that was waiting does not outlive stop, a broken body gets an
// answer, and an OpenCode left behind by an earlier agent does not keep the new one from starting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { createBrowserManager } from '../../agent/sidecars/browser-manager.js';
import { createOpencodeManager } from '../../agent/sidecars/opencode-manager.js';
import { waitFor, request } from '../helpers.js';

const free = () => new Promise((ok) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const child = () => Object.assign(new EventEmitter(), { pid: 1, exitCode: null, kill() {}, stdin: { end() {} } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const service = (port) => new Promise((ok) => { const s = http.createServer((q, r) => { r.writeHead(200); r.end('{}'); }).listen(port, '127.0.0.1', () => ok(s)); });

test('a browser service that is slow to start counts as running once it answers', async () => {
  const port = await free();
  const m = createBrowserManager({ cfg: { root: '.' }, port, readyTimeoutMs: 500, spawnFn: child });
  assert.equal(await m.start(), false);
  assert.equal(m.status().running, false);
  const s = await service(port);
  try { await waitFor(() => m.status().running, { timeout: 3000 }); assert.equal(m.status().error, null); }
  finally { await m.stop(); s.close(); }
});

test('stop takes back a restart that was waiting', async () => {
  const port = await free(), started = [];
  const s = await service(port);
  const m = createBrowserManager({ cfg: { root: '.' }, port, spawnFn: () => { const c = child(); started.push(c); return c; } });
  try {
    await m.start();
    started[0].emit('exit', 1);
    await m.stop();
    await sleep(2500);
    assert.equal(started.length, 1);
  } finally { s.close(); }
});

test('a body that is not JSON is answered', async () => {
  const port = await free();
  const s = await service(port);
  const m = createBrowserManager({ cfg: { root: '.' }, port, spawnFn: child });
  await m.start();
  const front = http.createServer((req, res) => m.proxy(req, res, '/read'));
  await new Promise((ok) => front.listen(0, '127.0.0.1', ok));
  try {
    const r = await fetch(`http://127.0.0.1:${front.address().port}/`, { method: 'POST', body: '{not json', signal: AbortSignal.timeout(2000) });
    assert.equal(r.status, 400);
  } finally { front.close(); await m.stop(); s.close(); }
});

test('with its port taken by a process left behind, OpenCode gets another one that the same policy pattern covers', async () => {
  const stray = net.createServer();
  await new Promise((ok) => { stray.once('error', ok); stray.listen(4096, '127.0.0.1', ok); });
  const args = [];
  const m = createOpencodeManager({ workspaceDir: (await import('node:os')).tmpdir(), serverUrl: 'http://127.0.0.1:1', modelToken: 'm', version: '1.19.1', command: 'x', env: {}, readyTimeoutMs: 50, backoff: { min: 60_000, max: 60_000, stable: 60_000 }, runProgram: async () => ({ code: 0, stdout: '1.19.1', stderr: '' }), spawnFn: (_c, a) => { args.push(a); return child(); }, fetchImpl: async () => { throw new Error('down'); } });
  try {
    await m.start();
    const port = args[0][args[0].indexOf('--port') + 1];
    assert.match(port, /^4096\d$/);
  } finally { await m.stop(); stray.close(); }
});
