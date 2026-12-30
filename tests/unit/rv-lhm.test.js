// From the review of 2026-12-29 (docs/decisions.md, RV).
// Sensor values with a decimal comma are read, and one that cannot be read is left out, not shown as 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLhm } from '../../shared/lhm.js';

const sensor = (Text, Value, SensorId, RawValue) => ({ Text, Value, SensorId, RawValue, Children: [] });
const tree = (...Children) => ({ Text: 'Sensor', Children });

test('a decimal comma is a decimal point', () => {
  const m = parseLhm(tree(sensor('CPU Total', '45,3 %', '/amdcpu/0/load/0'), sensor('Core (Tctl/Tdie)', '61,5 °C', '/amdcpu/0/temperature/2'),
    sensor('GPU Memory Used', '2048,0 MB', '/gpu-amd/5/smalldata/0'), sensor('Download Speed', '2,0 KB/s', '/nic/e/throughput/8', '2048,5 B/s')));
  assert.deepEqual([m.CPU_Load, m.CPU_Temperature, m.GPU_VRAM_Usage, m.Network_Speed_Bps], [45.3, 61.5, 2, 2048.5]);
});

test('a value that cannot be read is not there at all', () => {
  const m = parseLhm(tree(sensor('CPU Total', '-', '/amdcpu/0/load/0'), sensor('Core (Tctl/Tdie)', 'NaN °C', '/amdcpu/0/temperature/2'), sensor('CPU Core #1', '', '/amdcpu/0/load/2'),
    sensor('Memory Used', '12.0 GB', '/ram/data/0'), sensor('Memory Available', '?', '/ram/data/1'), sensor('GPU Memory Used', '- MB', '/gpu-amd/5/smalldata/0'),
    sensor('D3D Compute 0', '-', '/gpu-amd/5/load/1'), sensor('D3D Compute 1', '7.0 %', '/gpu-amd/5/load/2'), sensor('Download Speed', '-', '/nic/e/throughput/8', '-')));
  assert.deepEqual(m, { Memory_Usage: 12, GPU_Compute_Load: 7 });
});

test('a quiet network is 0, and both memory numbers make a total', () => {
  const m = parseLhm(tree(sensor('Upload Speed', '0.0 KB/s', '/nic/e/throughput/7', '0 B/s'), sensor('Memory Used', '12.0 GB', '/ram/data/0'), sensor('Memory Available', '20.0 GB', '/ram/data/1')));
  assert.deepEqual([m.Network_Speed_Bps, m.Memory_Total], [0, 32]);
});
