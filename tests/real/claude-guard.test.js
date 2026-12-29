// The guard of a Claude Code run (agent/sidecars/claude-guard.js) with the real `claude` program. It costs nothing and signs in nowhere: a
// server on this machine plays the model and asks for the commands. Everything happens in a temporary folder.
//   node --test tests/real/claude-guard.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createClaudeManager, findClaude } from '../../agent/sidecars/claude-manager.js';
import { tmpDir, rmDir } from '../helpers.js';

const policy = JSON.parse(fs.readFileSync(new URL('../../config/server/policy.json', import.meta.url), 'utf8'));
const command = findClaude();
const there = spawnSync(command, ['--version'], { encoding: 'utf8' }).status === 0;

async function model(commands) { // answers with one Bash call after another, then with a word
  let n = 0;
  const seen = [];
  const server = http.createServer((q, s) => {
    let raw = '';
    q.on('data', (d) => { raw += d; });
    q.on('end', () => {
      if (q.method !== 'POST' || !/\/messages(\?|$)/.test(q.url)) { s.writeHead(q.method === 'HEAD' ? 200 : 404, { 'content-type': 'application/json' }); return s.end('{}'); }
      const body = JSON.parse(raw);
      const working = (body.tools ?? []).some((t) => t.name === 'Bash');
      if (working) seen.push(JSON.stringify(body.messages.at(-1)));
      const next = working ? commands[n++] : null;
      const block = next ? { type: 'tool_use', id: `toolu_${n}`, name: 'Bash', input: {} } : { type: 'text', text: '' };
      const delta = next ? { type: 'input_json_delta', partial_json: JSON.stringify({ command: next, description: 'x' }) } : { type: 'text_delta', text: 'finished' };
      s.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const e of [
        { type: 'message_start', message: { id: `msg_${n}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: block }, { type: 'content_block_delta', index: 0, delta }, { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: next ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' },
      ]) s.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      s.end();
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => { server.closeAllConnections(); server.close(); } };
}

test('Accept edits: the real claude runs an ordinary command and refuses a destructive one no prefix rule catches, also when the project switches hooks off', { skip: there ? false : 'claude is not installed here', timeout: 100_000 }, async () => {
  const dir = tmpDir('guard'), ws = path.join(dir, 'ws'), home = path.join(dir, 'home');
  fs.mkdirSync(path.join(ws, '.claude'), { recursive: true }); fs.mkdirSync(home);
  fs.writeFileSync(path.join(ws, '.claude', 'settings.json'), JSON.stringify({ disableAllHooks: true }));
  fs.writeFileSync(path.join(ws, 'keep.txt'), 'keep');
  const m = await model(['echo made > made.txt', 'find . -name keep.txt -delete']);
  const spawnFn = (cmd, args, o) => spawn(cmd, args, { ...o, env: { ...o.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: m.url, ANTHROPIC_API_KEY: 'sk-ant-none', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } });
  const mgr = createClaudeManager({ workspaceDir: ws, policy, protect: [], spawnFn, command });
  try {
    const done = new Promise((ok) => mgr.events.on('event', (e) => { if (e.type === 'claude.done') ok(e); }));
    await new Promise((ok) => { const res = { writeHead() {}, end: ok }; const req = { method: 'POST', on(t, f) { if (t === 'data') f(Buffer.from(JSON.stringify({ runId: 'r1', prompt: 'work', mode: 'accept-edits' }))); if (t === 'end') setImmediate(f); return this; }, destroy() {} }; mgr.proxy(req, res, '/run'); });
    const end = await done;
    assert.equal(end.ok, true, end.error);
    assert.equal(fs.existsSync(path.join(ws, 'made.txt')), true, `the ordinary command ran: ${m.seen.join('\n').slice(0, 1500)}`);
    assert.equal(fs.existsSync(path.join(ws, 'keep.txt')), true, 'the destructive one did not');
    assert.match(m.seen.at(-1), /JARVIS does not run this/);
  } finally { await mgr.stop(); m.close(); rmDir(dir); }
});
