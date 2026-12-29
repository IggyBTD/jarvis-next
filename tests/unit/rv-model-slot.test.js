// From the review of 2026-12-29 (docs/decisions.md, RV).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import { createLlmProxy } from '../../server/core/llm-proxy.js';
import { createQueue } from '../../server/core/llm-queue.js';

test('a client that stops reading and then leaves gives the model slot back', async () => {
  const queue = createQueue({ concurrency: 1 });
  const chunk = Buffer.alloc(256 * 1024, 120);
  const llm = { raw: async (_b, { signal }) => ({ res: { status: 200, headers: new Headers(), body: (async function* () { while (!signal.aborted) { yield chunk; await new Promise((r) => setImmediate(r)); } })() }, arm() {}, done() {} }) };
  const proxy = createLlmProxy({ llm, queue, modelId: 'm' });
  const server = http.createServer((q, s) => proxy.handle(q, s, { role: 'agent', machine: 'mac' }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    const req = http.request({ port: server.address().port, host: '127.0.0.1', path: '/v1/chat/completions', method: 'POST' });
    req.on('error', () => {});
    req.end(JSON.stringify({ messages: [] }));
    const res = await new Promise((ok) => req.on('response', ok));
    res.on('error', () => {});
    res.pause();
    await new Promise((r) => setTimeout(r, 300)); // the pipe is full now
    req.destroy();
    const got = await Promise.race([queue.run('interactive', async () => 'free'), new Promise((r) => setTimeout(() => r('stuck'), 2000))]);
    assert.equal(got, 'free');
  } finally { server.closeAllConnections(); server.close(); }
});
