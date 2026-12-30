// From the review of 2026-12-29 (docs/decisions.md, RV).
// The Outlook and iCloud calendar tools give the model times on the user's clock, with the offset, and all-day events as their own dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerMicrosoftTools } from '../../server/core/microsoft-tools.js';
import { registerAppleTools } from '../../server/core/apple-tools.js';
import { saveToken } from '../../server/digest/google.js';
import { tmpDir, rmDir } from '../helpers.js';

process.env.JARVIS_TOKEN_KEY = 'test-key-at-least-16-chars';
const zone = 'Europe/Madrid';
const tool = (register, name, o) => { const tools = new Map(); register({ register: (d) => tools.set(d.name, d.handler) }, o); return tools.get(name); };

test('outlook: a 15:00 event reads as 15:00, an all-day event on the 24th as the 24th', async () => {
  const value = [
    // Graph is asked for UTC: an all-day event then comes as the two midnights of its own zone
    { id: 'd', subject: 'Holiday', isAllDay: true, start: { dateTime: '2026-12-23T23:00:00.0000000' }, end: { dateTime: '2026-12-24T23:00:00.0000000' } },
    { id: 'u', subject: 'Holiday told at midnight', isAllDay: true, start: { dateTime: '2026-12-25T00:00:00.0000000' }, end: { dateTime: '2026-12-26T00:00:00.0000000' } },
    { id: 't', subject: 'Call', start: { dateTime: '2026-12-24T14:00:00.0000000' }, end: { dateTime: '2026-12-24T14:30:00.0000000' } },
    { id: 's', subject: 'Summer', start: { dateTime: '2027-07-01T22:15:00.0000000' }, end: { dateTime: '2027-07-01T23:00:00.0000000' } },
  ];
  const run = tool(registerMicrosoftTools, 'microsoft_calendar_events', { timeZone: zone, now: () => Date.parse('2026-12-20T00:00:00Z'),
    accounts: { connected: () => [{ id: 'a', name: 'A', email: 'a@x.example', can: [] }] }, create: () => ({ api: async () => ({ value }) }) });
  const got = Object.fromEntries((await run({})).items.map((e) => [e.id, [e.start, e.end]]));
  assert.deepEqual(got.d, ['2026-12-24', '2026-12-25']);
  assert.deepEqual(got.u, ['2026-12-25', '2026-12-26']);
  assert.deepEqual(got.t, ['2026-12-24T15:00:00+01:00', '2026-12-24T15:30:00+01:00']);
  assert.deepEqual(got.s, ['2027-07-02T00:15:00+02:00', '2027-07-02T01:00:00+02:00']);
});

test('icloud: times are on the home clock, all-day dates stay dates', async () => {
  const dir = tmpDir('rvcal');
  try {
    const tokenFile = path.join(dir, 't.enc');
    saveToken(tokenFile, { token: 'abcd-efgh-ijkl-mnop', user: 'me@x.example' });
    const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20261224T140000Z\r\nDTEND:20261224T150000Z\r\nSUMMARY:Call\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:2\r\nDTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261225\r\nSUMMARY:Holiday\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
    const xml = (body) => `<d:multistatus xmlns:d="DAV:">${body}</d:multistatus>`;
    const fetchImpl = async (url, init) => {
      const b = String(init.body);
      const answer = init.method === 'REPORT' ? `<d:response><d:href>/c/home/1.ics</d:href><c:calendar-data>${ics}</c:calendar-data></d:response>`
        : b.includes('current-user-principal') ? '<d:current-user-principal><d:href>/me/</d:href></d:current-user-principal>'
          : b.includes('calendar-home-set') ? '<c:calendar-home-set><d:href>/c/</d:href></c:calendar-home-set>'
            : '<d:response><d:href>/c/home/</d:href><d:resourcetype><c:calendar/></d:resourcetype><d:displayname>Home</d:displayname></d:response>';
      return { ok: true, status: 207, url: String(url), text: async () => xml(answer) };
    };
    const run = tool(registerAppleTools, 'apple_calendar_events', { timeZone: zone, opts: { fetchImpl }, now: () => Date.parse('2026-12-20T00:00:00Z'),
      accounts: { connected: () => [{ id: 'a', name: 'A', email: 'me@x.example', tokenFile }] } });
    assert.deepEqual((await run({ days: 14 })).items.map((e) => [e.title, e.start, e.end]), [
      ['Holiday', '2026-12-24', '2026-12-25'],
      ['Call', '2026-12-24T15:00:00+01:00', '2026-12-24T16:00:00+01:00'],
    ]);
  } finally { rmDir(dir); }
});
