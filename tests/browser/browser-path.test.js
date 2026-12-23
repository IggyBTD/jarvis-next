// The whole way of the browser with nothing faked: router -> agent (HTTP, token, route list) -> manager -> sidecar process -> Chrome.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { testConfig, waitFor } from '../helpers.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { createAgent } from '../../agent/index.js';
import { createBrowserManager } from '../../agent/sidecars/browser-manager.js';
import { createAgentClient } from '../../server/core/agent-client.js';
import { generateTokens, loadTokens } from '../../server/core/auth.js';

let t, agent, manager, client, site;
before(async () => {
  t = testConfig(); generateTokens(t.cfg); const tokens = loadTokens(t.cfg);
  site = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<title>Local</title><h1>Hi</h1>'); }); await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  manager = createBrowserManager({ cfg: t.cfg, workspaceDir: t.dataDir, port: 4055 });
  assert.equal(await manager.start(), true);
  agent = createAgent({ cfg: t.cfg, machineId: 'pc', registry: createRegistry({ cfg: t.cfg, machineId: 'pc' }), sidecars: { browser: manager }, tokens });
  t.cfg.machines.machines.pc.agentPort = (await agent.listen(0, '127.0.0.1')).port;
  client = createAgentClient({ machines: { pc: { label: 'PC', host: '127.0.0.1', agentPort: t.cfg.machines.machines.pc.agentPort } }, tokens: () => tokens.machines.pc[0] });
});
after(async () => { await manager?.stop(); await agent?.close?.(); site?.close(); await new Promise((k) => setTimeout(k, 1500)); t?.cleanup(); });

test('the live picture and the person\'s actions pass through the agent; other routes do not exist', async () => {
  const url = `http://127.0.0.1:${site.address().port}/`;
  const gone = new AbortController();
  const r = await client.browserStream('pc', { signal: gone.signal });
  assert.equal(r.status, 200);
  const reader = r.body.getReader(); const types = new Set(); let text = '';
  (async () => { try { for (;;) { const { done, value } = await reader.read(); if (done) return; types.add(value[0]); text += Buffer.from(value).toString('latin1'); } } catch { /* ended by the test */ } })();
  const opened = await client.browser('pc', 'POST', '/view_navigate', { url });
  assert.equal(opened.json.title, 'Local');
  await waitFor(() => (types.has(2) || types.has(3)) && /"title":"Local"/.test(text), { timeout: 8000 });
  gone.abort();
  assert.equal((await client.browser('pc', 'POST', '/navigate', { url })).json.status, 'refused');
  assert.deepEqual((await client.browser('pc', 'GET', '/view_site')).json, { status: 'ok', host: null, icon: null, loading: false }, 'the site of JARVIS\'s side, not the page of the person');
  await assert.rejects(async () => { const x = await client.browser('pc', 'POST', '/view_evil', {}); if (x.status >= 400) throw new Error('refused'); });
});
