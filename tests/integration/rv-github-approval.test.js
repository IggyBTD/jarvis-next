// From the review of 2026-12-29 (docs/decisions.md, RV).
// A yes on the card is for what the card showed: a commit pushed or a file changed meanwhile stops the change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from '../rig.js';
import { createGithub, registerGithubWrites } from '../../server/core/github-tools.js';

test('the merge carries the head that was shown, and a file that moved is not overwritten', async () => {
  const r = await makeRig({ enableAll: true });
  const at = { head: 'aaa111', file: 'f1' };
  const sent = [];
  const answer = (status, body) => new Response(JSON.stringify(body), { status });
  const fetchImpl = async (url, { method = 'GET', body } = {}) => {
    if (method !== 'GET') { sent.push({ url, body: JSON.parse(body) }); return answer(200, { sha: 'merged1234567', commit: {} }); }
    if (/pulls\/3$/.test(url)) return answer(200, { title: 'Fix', user: { login: 'bo' }, state: 'open', head: { ref: 'fix', sha: at.head }, base: { ref: 'main' }, changed_files: 1, additions: 1, deletions: 0 });
    if (/contents\/a\.js/.test(url)) return answer(200, { sha: at.file, size: 3, encoding: 'base64', content: Buffer.from('old').toString('base64') });
    return answer(200, { default_branch: 'main' });
  };
  registerGithubWrites(r.router, { accounts: { connected: () => [{ id: '1', name: 'G', email: 'octo' }] }, create: () => createGithub({ token: 't', fetchImpl }) });
  // answers yes to the next card, after the world has moved on
  const yesAfter = (move) => { const off = r.bus.subscribe((m) => { if (m.type === 'gate.request') { off(); move(); r.gate.reply(m.request.id, 'approve', 'test'); } }); };
  const call = (name, args) => r.router.invoke({ name, args }, { target: 'pc', source: 'user' });
  try {
    yesAfter(() => { at.head = 'bbb222'; });
    await call('github_pull_request', { repo: 'o/r', do: 'merge', number: 3 });
    assert.equal(sent.at(-1).body.sha, 'aaa111', 'GitHub refuses the merge when its head is another one by now');

    const n = sent.length;
    yesAfter(() => { at.file = 'f2'; });
    const out = await call('github_file_write', { repo: 'o/r', do: 'write', path: 'a.js', message: 'm', content: 'new' });
    assert.equal(out.ok, false, out.content);
    assert.match(out.content, /changed while/);
    assert.equal(sent.length, n);

    yesAfter(() => {});
    assert.equal((await call('github_file_write', { repo: 'o/r', do: 'write', path: 'a.js', message: 'm', content: 'new' })).ok, true);
    assert.equal(sent.at(-1).body.sha, 'f2');
  } finally { await r.close(); }
});
