// From the review of 2026-12-29 (docs/decisions.md, RV).
// The old browser sidecar answers only under its own name, so a rebound web name cannot read its page, and a failed OpenSky
// call is not made again with every request.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitFor } from '../helpers.js';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'sidecars', 'browser', 'server.mjs');
const free = () => new Promise((ok) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
let sky; let child; let port; let asked = 0;
const get = (p, headers = {}) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: p, headers }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => ok({ status: r.statusCode, body: b })); }).on('error', no));
before(async () => {
  sky = http.createServer((req, res) => { asked += 1; res.writeHead(429); res.end(); });
  await new Promise((ok) => sky.listen(0, '127.0.0.1', ok));
  port = await free();
  child = spawn(process.execPath, [script, '--parent-stdin', '--port', String(port)], { stdio: ['pipe', 'ignore', 'inherit'], env: { ...process.env, OPENSKY_API_URL: `http://127.0.0.1:${sky.address().port}/`, NO_PROXY: '127.0.0.1' } });
  await waitFor(() => get('/health').catch(() => null), { timeout: 8000, step: 100 });
});
after(() => { child?.stdin.end(); child?.kill(); sky?.close(); });

test('only 127.0.0.1, localhost and [::1] with its port are answered', async () => {
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) assert.equal((await get('/health', { host })).status, 200, host);
  for (const host of [`evil.example:${port}`, 'evil.example', `127.0.0.1.evil.example:${port}`, `localhost:${port + 1}`]) {
    for (const p of ['/health', '/shot', '/osint/watch']) assert.equal((await get(p, { host })).status, 403, `${host} ${p}`);
  }
});

test('after a failed OpenSky call the next request does not ask again at once', async () => {
  const a = JSON.parse((await get('/osint/aircraft')).body);
  assert.match(a.error, /limit/);
  const b = JSON.parse((await get('/osint/aircraft?force=1')).body);
  assert.equal(b.error, a.error);
  assert.equal(asked, 1);
});
