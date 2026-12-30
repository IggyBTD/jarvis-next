// From the review of 2026-12-29 (docs/decisions.md, RV).
// A list that was cut says so, and an account that failed is named before the list, where the cut for length cannot lose it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerGoogleTools } from '../../server/core/google-tools.js';
import { registerMicrosoftTools } from '../../server/core/microsoft-tools.js';
import { registerGithubTools } from '../../server/core/github-tools.js';

const two = { connected: () => [{ id: '1', name: 'A', email: 'a@x.example' }, { id: '2', name: 'B', email: 'b@x.example' }] };
const tools = (register, o) => { const m = new Map(); register({ register: (d) => m.set(d.name, d.handler) }, o); return m; };

test('Google and Microsoft say when there is more than what is listed', async () => {
  const google = (nextPageToken) => tools(registerGoogleTools, { accounts: two, clientFile: 'x', create: ({ tokenFile }) => ({ endpoints: {}, api: async () => { if (tokenFile === 'bad') throw new Error('down'); return { items: [{ id: 'e', start: { date: '2026-12-30' } }], nextPageToken }; } }) });
  assert.equal((await google('p2').get('google_calendar_events')({})).more, true);
  assert.equal((await google(undefined).get('google_calendar_events')({})).more, undefined);
  const ms = tools(registerMicrosoftTools, { accounts: two, clientFile: 'x', create: () => ({ api: async () => ({ value: [], '@odata.nextLink': 'https://next' }) }) });
  assert.equal((await ms.get('microsoft_calendar_events')({})).more, true);
  const gh = tools(registerGithubTools, { accounts: two, create: () => ({ api: async () => Array.from({ length: 100 }, (_, i) => ({ full_name: `o/r${i}` })) }) });
  assert.equal((await gh.get('github_repos')({ max: 5 })).more, true);
});

test('the errors come before the items', async () => {
  const accounts = { connected: () => [{ id: '1', name: 'A', email: 'a@x.example', tokenFile: 'bad' }, { id: '2', name: 'B', email: 'b@x.example', tokenFile: 'good' }] };
  const google = tools(registerGoogleTools, { accounts, clientFile: 'x', create: ({ tokenFile }) => ({ endpoints: {}, api: async () => { if (tokenFile === 'bad') throw new Error('down'); return { items: [] }; } }) });
  assert.deepEqual(Object.keys(await google.get('google_calendar_events')({})), ['errors', 'items']);
  const gh = tools(registerGithubTools, { accounts, create: ({ tokenFile }) => ({ api: async () => { if (tokenFile === 'bad') throw new Error('down'); return []; } }) });
  assert.deepEqual(Object.keys(await gh.get('github_repos')({})), ['errors', 'items']);
});
