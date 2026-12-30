// From the review of 2026-12-29 (docs/decisions.md, RV).
// An old repeating reminder moves on at once, at the same clock time, and fired ones do not pile up in the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createReminders, nextTime, localToMs } from '../../server/core/reminders.js';
import { tmpDir, rmDir } from '../helpers.js';

const zone = 'Europe/Madrid';
const at = (s) => localToMs(s, zone);

test('the next time of a reminder years old is found at once and is right across summer time and month ends', () => {
  const t0 = performance.now();
  const next = (first, every, now) => nextTime({ at: at(first), first: at(first), every }, at(now), zone);
  assert.equal(next('2023-01-02 08:30', 'day', '2026-03-28 09:00'), at('2026-03-29 08:30'));
  assert.equal(next('2023-01-02 08:30', 'weekday', '2026-12-25 09:00'), at('2026-12-28 08:30'));
  assert.equal(next('2023-01-02 08:30', 'week', '2026-12-28 08:30'), at('2027-01-04 08:30'));
  assert.equal(next('2023-01-31 08:30', 'month', '2026-02-01 00:00'), at('2026-02-28 08:30'));
  assert.equal(next('2023-01-31 08:30', 'month', '2026-12-31 08:29'), at('2026-12-31 08:30'));
  assert.equal(next('2023-03-25 02:30', 'day', '2026-03-28 12:00'), at('2026-03-29 03:30'));
  assert.ok(performance.now() - t0 < 1000, `${Math.round(performance.now() - t0)} ms`);
});

test('a fired reminder is dropped after a week', () => {
  const dir = tmpDir('rv-rem');
  let now = at('2026-01-01 08:00');
  const r = createReminders({ dataDir: dir, bus: { publish() {} }, clientCount: () => 1, timezone: zone, now: () => now });
  try {
    r.add({ text: 'once', at: now });
    r.add({ text: 'daily', at: now, every: 'day' });
    for (let day = 0; day < 30; day++) { r.tick(); now += 86_400_000; }
    const kept = JSON.parse(fs.readFileSync(path.join(dir, 'reminders.json'), 'utf8'));
    assert.ok(kept.length <= 10, `${kept.length} rows`);
    assert.deepEqual(r.list().map((x) => x.text), ['daily']);
  } finally { rmDir(dir); }
});
