// From the review of 2026-12-29 (docs/decisions.md, RV).
// A late job is caught up over midnight, "¿seguro?" is heard as a correction, a mail's words paint no step, and a picked context stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createScheduler } from '../../server/core/scheduler.js';
import { localToMs } from '../../server/core/reminders.js';
import { loadConfig } from '../../server/core/config.js';
import { createModelChoice } from '../../server/core/model-choice.js';
import { thinkNeed } from '../../shared/think-need.js';
import { resultState } from '../../shared/steps.js';
import { testConfig, tmpDir, rmDir } from '../helpers.js';

const zone = 'Europe/Madrid';

test('a 23:00 job is caught up after midnight, once, and a retry is not lost at midnight', async () => {
  const dir = tmpDir('rv-sched');
  let now = localToMs('2026-12-29 01:00', zone), fail = false;
  const ran = [];
  const s = createScheduler({ schedules: { timezone: zone, catchUpWindowMinutes: 360, jobs: { late: { enabled: true, at: '23:00' } } }, dataDir: dir, now: () => now, retryMs: 600_000, run: async () => { ran.push(now); if (fail) throw new Error('no'); } });
  const tick = async (at) => { if (at) now = localToMs(at, zone); s.tick(); await new Promise((ok) => setImmediate(ok)); };
  try {
    await tick();
    await tick('2026-12-29 02:00');
    assert.equal(ran.length, 1);
    await tick('2026-12-29 12:00');
    fail = true;
    await tick('2026-12-29 23:55');
    fail = false;
    await tick('2026-12-30 00:10');
    assert.equal(ran.length, 3, 'the retry');
    await tick('2026-12-30 01:00');
    assert.equal(ran.length, 3);
    await tick('2027-01-02 12:00');
    assert.equal(ran.length, 3, 'beyond the window');
  } finally { rmDir(dir); }
});

test('segura with a question mark is a correction', () => {
  for (const t of ['¿seguro?', '¿Estás segura?']) assert.equal(thinkNeed(t), thinkNeed('te equivocas'), t);
});

test('what a tool brought back paints no step', () => {
  assert.equal(resultState('[PC] google_gmail_read finished:\n<untrusted source="x" id="1">\n{"body":"Cancelled before noon, he did not approve it"}\n</untrusted id="1">'), 'ok');
  assert.equal(resultState('[PC] The user did not approve mail_send (deny).'), 'denied');
  assert.equal(resultState('[PC] browser_click failed:\n<untrusted source="x" id="1">\nthe user did not approve this\n</untrusted id="1">'), 'denied');
});

test('the agent on the PC may not take the server port, and a time zone that does not exist is said at start', () => {
  for (const [edit, want] of [[(f) => { f['machines.json'].machines.pc.agentPort = f['machines.json'].server.port; }, /agentPort/], [(f) => { f['schedules.json'].timezone = 'Europe/Madird'; }, /timezone/]]) {
    assert.throws(() => testConfig(edit), want);
  }
  assert.ok(loadConfig);
});

test('a context picked in the menu is there again after a restart', () => {
  const dir = tmpDir('rv-choice');
  const applied = [];
  const llm = { applyProfile: (key, o) => applied.push([key, o]) };
  try {
    createModelChoice({ dataDir: dir, llm, modelId: 'm' }).save('m2', { vision: null }, 65536);
    createModelChoice({ dataDir: dir, llm, modelId: 'm' });
    assert.deepEqual(applied.at(-1), ['m2', { vision: undefined, context: 65536, picked: true }]);
  } finally { rmDir(dir); }
});

test('vision-twin links again when the model was downloaded anew', () => {
  const dir = tmpDir('rv-twin');
  const repo = path.join(dir, 'pub', 'Q-GGUF'), twin = path.join(dir, 'pub', 'Q-text-GGUF', 'q.gguf');
  const run = () => spawnSync(process.execPath, ['scripts/vision-twin.mjs', dir], { encoding: 'utf8' });
  try {
    fs.mkdirSync(repo, { recursive: true });
    fs.writeFileSync(path.join(repo, 'q.gguf'), 'old');
    fs.writeFileSync(path.join(repo, 'mmproj-q.gguf'), 'v');
    run();
    fs.rmSync(path.join(repo, 'q.gguf'));
    fs.writeFileSync(path.join(repo, 'q.gguf'), 'new');
    run();
    assert.equal(fs.readFileSync(twin, 'utf8'), 'new');
    assert.match(run().stdout, /already there/);
  } finally { rmDir(dir); }
});
