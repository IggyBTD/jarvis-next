// From the review of 2026-12-29 (docs/decisions.md, RV).
// The status names the file that was touched, the newest comments come back, a date that does not exist is refused, and a workflow
// file is known however its path is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerAccountWrites, eventTimes } from '../../server/core/account-writes.js';
import { registerGithubTools, githubTiers } from '../../server/core/github-tools.js';

test('the file in the status is the one that was trashed', async () => {
  const tools = new Map();
  const files = { get: async () => ({ name: 'budget.xlsx', type: 'x' }), trash: async () => {}, rename: async () => {} };
  registerAccountWrites({ register: (d) => tools.set(d.name, d) }, { timezone: 'Europe/Madrid', services: { google: { accounts: { connected: () => [{ id: '1', name: 'A', can: ['files'] }] }, clientFor: () => ({}), files } } });
  const run = (o) => tools.get('drive_write').handler({ service: 'google', id: 'f', ...o });
  assert.equal((await run({ do: 'trash', name: 'notes.txt' })).status, 'Moved to the trash: budget.xlsx');
  assert.equal((await run({ do: 'rename', name: 'new.xlsx' })).status, 'Renamed new.xlsx');
});

test('the last ten comments are the last ten', async () => {
  const all = Array.from({ length: 11 }, (_, i) => ({ user: { login: 'u' }, body: `c${i + 1}` }));
  const tools = new Map();
  registerGithubTools({ register: (d) => tools.set(d.name, d.handler) }, { accounts: { connected: () => [{ id: '1', name: 'G' }] }, create: () => ({ api: async (p) => {
    const page = Number(/[?&]page=(\d+)/.exec(p)?.[1]);
    return p.includes('/comments') ? all.slice((page - 1) * 10, page * 10) : { comments: all.length, title: 't' };
  } }) });
  const got = await tools.get('github_read_issue')({ repo: 'o/r', number: 1 });
  assert.deepEqual(got.lastComments.map((c) => c.text), all.slice(1).map((c) => c.body));
});

test('dates that do not exist, and workflow paths', () => {
  for (const start of ['2026-02-30T10:00Z', '2026-04-31T10:00+02:00', '2026-02-30', '2026-13-01T10:00Z']) assert.throws(() => eventTimes({ start }, 'Europe/Madrid'), /not a real date/, start);
  assert.equal(eventTimes({ start: '2026-03-01T00:30+02:00' }, 'Europe/Madrid').start, '2026-02-28T22:30:00.000Z');
  for (const path of ['.github//workflows/x.yml', '/.github/./workflows/x.yml', '.GitHub/Workflows//x.yml']) assert.equal(githubTiers.github_file_write({ do: 'write', path }), 'T3', path);
});
