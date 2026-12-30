// From the review of 2026-12-29 (docs/decisions.md, RV).
// A send whose answer is lost may have gone out: it is never reported as not sent, or it would be sent twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerAccountWrites } from '../../server/core/account-writes.js';
import { mail as google } from '../../server/core/writes/google.js';
import { mail as microsoft } from '../../server/core/writes/microsoft.js';
import { createGithub } from '../../server/core/github-tools.js';
import { createNotion } from '../../server/core/notion-tools.js';

const late = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
const cut = () => new TypeError('fetch failed', { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) });

function send(api, g) {
  const tools = new Map();
  registerAccountWrites({ register: (d) => tools.set(d.name, d) }, { timezone: 'Europe/Madrid', services: { x: null, google: { accounts: { connected: () => [{ id: '1', name: 'A', email: 'a@x.example', can: ['mail', 'calendar', 'files'] }] }, clientFor: () => g, mail: api, calendar: { create: async () => { throw late(); } } } } });
  return { mail: () => tools.get('mail_send').handler({ service: 'google', to: ['b@x.example'], subject: 's', body: 'x' }), event: () => tools.get('calendar_change').handler({ service: 'google', do: 'create', title: 't', start: '2026-12-30T10:00' }) };
}

test('no answer to a send or a new event: the outcome is said to be unknown', async () => {
  for (const lost of [late, cut]) {
    const g = { endpoints: {}, api: async () => { throw lost(); } };
    await assert.rejects(send(google, g).mail(), /not known whether the mail was sent.*Sent/);
    const ms = { api: async (path) => { if (path.endsWith('/send')) throw lost(); return { id: 'd1' }; } };
    await assert.rejects(send(microsoft, ms).mail(), (e) => /not known whether/.test(e.message) && !/was not sent/.test(e.message));
  }
  await assert.rejects(send(google, {}).event(), /not known whether the event was made.*calendar/);
  const refused = { endpoints: {}, api: async () => { throw Object.assign(new Error('Google answered 400'), { status: 400 }); } };
  await assert.rejects(send(google, refused).mail(), /answered 400/);
  const offline = { endpoints: {}, api: async () => { throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }); } };
  await assert.rejects(send(google, offline).mail(), /fetch failed/, 'it never left');
});

test('GitHub and Notion say the same of a change, and nothing of the kind of a read', async () => {
  const fetchImpl = async () => { throw late(); };
  const gh = createGithub({ token: 't', fetchImpl }), notion = createNotion({ token: 't', fetchImpl });
  await assert.rejects(gh.api('/repos/o/r/issues', { method: 'POST', body: {} }), /not known whether/);
  await assert.rejects(notion.api('/pages', { a: 1 }), /not known whether/);
  await assert.rejects(gh.api('/user'), /timeout/);
  await assert.rejects(notion.api('/search', { query: 'x' }), /timeout/);
});
