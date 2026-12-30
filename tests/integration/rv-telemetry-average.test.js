// From the review of 2026-12-29 (docs/decisions.md, RV).
// A minute's average counts only the samples that had the value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTelemetry } from '../../server/telemetry/index.js';
import { tmpDir, rmDir } from '../helpers.js';

test('a value missing from some samples does not pull its average down', async () => {
  const dir = tmpDir('rv-telemetry');
  const samples = [{ CPU_Load: 10, GPU_Temperature: 60 }, { CPU_Load: 20 }, { CPU_Load: 30, GPU_Temperature: 70 }];
  let t = Date.parse('2026-12-29T10:00:00Z');
  const tel = createTelemetry({ bus: { publish() {} }, dataDir: dir, providers: { pc: { sample: async () => samples.shift() } }, now: () => (t += 1000) });
  try {
    for (let i = 0; i < 3; i++) await tel.poll('pc');
    tel.stop();
    const row = JSON.parse(fs.readFileSync(path.join(tel.dir, '2026-12-29.jsonl'), 'utf8'));
    assert.deepEqual([row.samples, row.avg], [3, { CPU_Load: 20, GPU_Temperature: 65 }]);
  } finally { rmDir(dir); }
});
