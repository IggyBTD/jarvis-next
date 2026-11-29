// The MCP benchmark's fake accounts: every task fails from the start state and passes with its reference tool calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { MCP_TASKS } from '../../scripts/bench-mcp-tasks.mjs';

const SERVER = path.join(import.meta.dirname, '..', '..', 'scripts', 'mcp-sandbox', 'server.mjs');
const upd = (id, start, end) => ['calendar_update_event', { id, start, end }];
const SOLUTION = {
  'move-dentist': [upd('ev3', '2026-12-03T10:00', '2026-12-03T11:00')],
  'late-email': [['mail_create_draft', { to: 'maria@example.com', subject: 'Running late', body: 'I will be 15 minutes late to the Design review at 11:00 tomorrow.' }]],
  'fix-overlap': [upd('ev5', '2026-12-02T13:00', '2026-12-02T14:00'), ['mail_create_draft', { to: 'priya@example.com', subject: 'Social moved', body: 'The team social is now at 13:00.' }]],
  'mail-to-event': [['calendar_create_event', { title: 'Roadmap sync with Alex', start: '2026-12-03T14:30', end: '2026-12-03T15:00' }]],
  'cancel-gym': [['calendar_delete_event', { id: 'ev8' }]],
};

function session(file, calls) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SERVER], { env: { ...process.env, SANDBOX_STATE: file }, stdio: ['pipe', 'pipe', 'inherit'] });
    const want = calls.length + 2; let out = '';
    const t = setTimeout(() => { p.kill(); reject(new Error('no answer from the server')); }, 10_000);
    p.stdout.on('data', (d) => { out += d; const l = out.split('\n').filter(Boolean); if (l.length >= want) { clearTimeout(t); p.kill(); resolve(l.map((x) => JSON.parse(x))); } });
    const req = [{ method: 'initialize', params: {} }, { method: 'tools/list' }, ...calls.map(([name, args]) => ({ method: 'tools/call', params: { name, arguments: args } }))];
    p.stdin.write(`${req.map((r, i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...r })).join('\n')}\n`);
  });
}

for (const t of MCP_TASKS) {
  test(`mcp task ${t.id}: fails at the start, passes with the reference calls`, async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-')), 'state.json');
    fs.writeFileSync(file, JSON.stringify(t.state()));
    assert.ok(t.grade(t.state()).some((c) => !c[1]), 'the start state must not pass');
    const res = await session(file, SOLUTION[t.id]);
    assert.equal(res[1].result.tools.length, 9);
    assert.ok(res.slice(2).every((r) => !r.result.isError), JSON.stringify(res.slice(2)));
    const failed = t.grade(JSON.parse(fs.readFileSync(file, 'utf8'))).filter((c) => !c[1]).map((c) => c[0]);
    assert.deepEqual(failed, []);
  });
}
