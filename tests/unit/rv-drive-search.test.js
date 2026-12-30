// From the review of 2026-12-29 (docs/decisions.md, RV).
// Drive refuses orderBy on a query with fullText ("Sorting is not supported for queries with fullText terms"), so every search failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerGoogleTools } from '../../server/core/google-tools.js';

test('drive search does not ask Drive to sort, and gives the newest first', async () => {
  const tools = new Map(), asked = [];
  const api = async (base, url) => {
    asked.push(url);
    const q = new URL(url, 'http://x').searchParams;
    if (q.has('orderBy') && q.get('q').includes('fullText')) throw Object.assign(new Error('Google answered 400'), { status: 400 });
    return { files: [['old', '2025-01-01T00:00:00Z'], ['new', '2026-12-01T00:00:00Z'], ['mid', '2026-03-01T00:00:00Z']].map(([id, modifiedTime]) => ({ id, name: id, mimeType: 'text/plain', modifiedTime })) };
  };
  registerGoogleTools({ register: (d) => tools.set(d.name, d.handler) }, { accounts: { connected: () => [{ id: 'a', name: 'A', email: 'a@x.example', can: [] }] }, clientFile: 'x', create: () => ({ endpoints: { drive: '' }, api }) });
  assert.deepEqual((await tools.get('google_drive_search')({ query: 'budget' })).items.map((f) => f.id), ['new', 'mid', 'old']);
  assert.ok(asked[0].includes('fullText'));
});
