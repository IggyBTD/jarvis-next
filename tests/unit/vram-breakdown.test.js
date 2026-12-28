// scripts/vram-breakdown.mjs: the arithmetic, the reading of Windows' counters, and that it only ever reads. The counters below are made up
// in the shape Get-Counter gives; the sizes are those of docs/voice-models-2026-12-23.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askLmStudio, breakdown, cardOf, loadedModels, modelFiles, parseWindows, perToken, report, savedSettings, WINDOWS_SCRIPT } from '../../scripts/vram-breakdown.mjs';

const G = 2 ** 30;
const near = (a, b, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const KEY = 'ternary-bonsai-2.5-27b';
const LIST = { models: [
  { type: 'llm', key: KEY, size_bytes: 8843324800, capabilities: { vision: true }, loaded_instances: [{ id: KEY, config: { context_length: 98304, flash_attention: true, parallel: 1 } }] },
  { type: 'llm', key: 'qwen/qwen3-14b', size_bytes: 9e9, loaded_instances: [] },
] };
const MODEL = loadedModels(LIST)[0];
const FILES = { folder: 'x', names: ['m.gguf'], weights: 7.37 * G, vision: 0.87 * G };
const SAVED = { load: { fields: [
  { key: 'llm.load.llama.kCacheQuantizationType', value: { checked: true, value: 'q8_0' } }, { key: 'llm.load.llama.vCacheQuantizationType', value: { checked: true, value: 'q8_0' } },
  { key: 'llm.load.llama.flashAttention', value: true }, { key: 'llm.load.llama.evalBatchSize', value: 512 }, { key: 'llm.load.numParallelSessions', value: 1 }, { key: 'llm.load.llama.speculativeDecoding.draftMtp', value: true },
] } };
const card = 'luid_0x00000000_0x0000d1e4_phys_0', chip = 'luid_0x00000000_0x0000ffff_phys_0';
const c = (what, inst, kind, gib) => ({ path: `\\\\pc\\gpu ${what} memory(${inst})\\${kind} usage`, value: gib * G });
const WIN = {
  counters: [
    c('adapter', card, 'dedicated', 14.5), c('adapter', card, 'shared', 0.6), c('adapter', chip, 'dedicated', 0.4), c('adapter', chip, 'shared', 1.5),
    c('process', `pid_100_${card}`, 'dedicated', 12.4), c('process', `pid_100_${card}`, 'shared', 0.3), c('process', `pid_200_${card}`, 'dedicated', 1.1), c('process', `pid_100_${chip}`, 'dedicated', 0),
    c('process', `pid_300_${chip}`, 'dedicated', 0.3), { path: '\\\\pc\\processor(_total)\\% processor time', value: 5 },
  ],
  processes: [{ id: 100, name: 'llama-server' }, { id: 200, name: 'chrome' }, { id: 300, name: 'dwm' }],
  cards: [{ name: 'Radeon RX 9070', bytes: 17095983104 }, { name: 'Radeon Graphics', bytes: 536870912 }],
};

test('the sum: weights, context and vision from L-09, and what is left over', () => {
  near(perToken() * 32768, 1.236, 0.001); // (13.6 - 10.2) over 90,112 tokens
  const b = breakdown({ model: MODEL, files: FILES, settings: savedSettings(SAVED), measured: 12.7 });
  near(b.weights, 7.37); near(b.context, 3.71); near(b.vision, 1.2); near(b.known, 12.28); near(b.rest, 0.42);
  assert.deepEqual(b.notes, []);
  // a smaller cache type takes its share only; without vision there is none
  const q4 = savedSettings({ load: { fields: ['k', 'v'].map((x) => ({ key: `llm.load.llama.${x}CacheQuantizationType`, value: { checked: true, value: 'q4_0' } })) } });
  near(breakdown({ model: MODEL, files: FILES, settings: q4 }).context, 3.71 * 4.5 / 8.5);
  assert.equal(breakdown({ model: { ...MODEL, vision: false }, files: { ...FILES, vision: null } }).vision, 0);
});

test('what cannot be known is said, never made up', () => {
  const nothing = breakdown({ model: MODEL });
  near(nothing.weights, 8.24); // LM Studio's number has the vision file in it
  assert.match(nothing.notes.join(' '), /counted twice/);
  assert.match(nothing.notes.join(' '), /cache type could not be read; q8_0 is assumed/);
  assert.equal(nothing.rest, null);
  assert.equal(breakdown({ model: { ...MODEL, context: null }, files: FILES }).context, null);
  const other = breakdown({ model: { ...MODEL, key: 'qwen/qwen3-14b', vision: false }, files: FILES });
  assert.equal(other.context, null);
  assert.match(other.notes[0], /only ever measured on Bonsai/);
  const text = report({ lm: { loaded: [] }, winError: 'the counters are only on Windows' });
  assert.match(text, /No model is loaded/);
  assert.match(text, /could not be read: the counters are only on Windows/);
  assert.match(report({ lm: { error: 'LM Studio did not answer' } }), /LM Studio did not answer/);
});

test('Windows counters become cards and processes; the model\'s card is the one LM Studio is on', () => {
  const win = parseWindows(JSON.stringify(WIN));
  assert.equal(win.adapters.length, 2);
  const { adapter, model } = cardOf(win);
  near(adapter.dedicated / G, 14.5);
  assert.equal(model.name, 'llama-server');
  near((model.dedicated + model.shared) / G, 12.7);
  assert.deepEqual(adapter.processes.map((p) => p.pid), [100, 200]);
  for (const bad of ['', 'Get-Counter : error', '{}', '{"counters":[],"processes":[]}']) assert.equal(parseWindows(bad), null, bad);
  assert.equal(parseWindows(JSON.stringify({ counters: WIN.counters[0], processes: WIN.processes[0] })).adapters.length, 1); // a list of one comes as the thing itself
  // LM Studio's window alone is not a model
  const idle = parseWindows(JSON.stringify({ counters: [c('adapter', card, 'dedicated', 2), c('process', `pid_5_${card}`, 'dedicated', 0.2)], processes: [{ id: 5, name: 'LM Studio' }] }));
  assert.equal(cardOf(idle).model, null);
  assert.equal(cardOf(null), null);
});

test('the report names what was read, what is an estimate and what is left', () => {
  const text = report({ lm: { loaded: [MODEL] }, models: [{ model: MODEL, files: FILES, settings: savedSettings(SAVED) }], win: parseWindows(JSON.stringify(WIN)) });
  assert.match(text, /In use on the card +14\.50 GiB +15\.6 GB in units of 1000; the largest card here has 15\.92 GiB/);
  assert.match(text, /llama-server \(100\) +12\.70 GiB +the model/);
  assert.match(text, /On no process's account +1\.00 GiB/);
  assert.match(text, /Weights +7\.37 GiB +estimate/);
  assert.match(text, /Context +3\.71 GiB +estimate/);
  assert.match(text, /Not explained +0\.42 GiB/);
  assert.match(text, /flash_attention true, parallel 1/);
  assert.doesNotMatch(text, /NaN|undefined|null/);
  const two = report({ lm: {}, models: [{ model: MODEL, files: FILES, settings: null }, { model: { ...MODEL, key: 'b' }, files: null, settings: null }] });
  assert.match(two, /More than one model is loaded/);
});

test('the model\'s files: the folder of that name, the vision file apart, and nothing when it is not certain', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vram-'));
  const put = (p, n) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), Buffer.alloc(n)); };
  try {
    put('prism-ml/Ternary-Bonsai-2.5-27B-GGUF/Ternary-Bonsai-2.5-27B-Q2_0-mtp.gguf', 700); put('prism-ml/Ternary-Bonsai-2.5-27B-GGUF/mmproj-F16.gguf', 80);
    put('prism-ml/Ternary-Bonsai-2.5-27B-text-GGUF/Ternary-Bonsai-2.5-27B-Q2_0-mtp.gguf', 700);
    put('a/Parts-GGUF/p-00001-of-00002.gguf', 10); put('a/Parts-GGUF/p-00002-of-00002.gguf', 5);
    put('a/Many-GGUF/m-Q4.gguf', 10); put('a/Many-GGUF/m-Q8.gguf', 20);
    const f = modelFiles(root, KEY);
    assert.deepEqual([f.weights, f.vision], [700, 80]);
    assert.equal(modelFiles(root, `${KEY}-text`).vision, null);
    assert.equal(modelFiles(root, 'a/parts').weights, 15);
    assert.equal(modelFiles(root, 'many'), null);
    assert.equal(modelFiles(root, 'not-there'), null);
    assert.equal(modelFiles(path.join(root, 'nowhere'), KEY), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('it only reads: one kind of request to LM Studio, and a script that changes nothing', async () => {
  const asked = [];
  const fetchImpl = async (url, init = {}) => { asked.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`); return new Response(JSON.stringify(LIST)); };
  const config = { baseUrl: 'http://127.0.0.1:1234/v1', modelId: KEY, contextLength: 98304, profiles: {} };
  const { loaded } = await askLmStudio({ config, fetchImpl });
  assert.deepEqual(loaded.map((m) => [m.key, m.context, m.vision]), [[KEY, 98304, true]]);
  assert.deepEqual([...new Set(asked)], ['GET /api/v1/models']);
  const down = await askLmStudio({ config, fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); } });
  assert.match(down.error, /could not be read \(ECONNREFUSED\)/);
  assert.deepEqual([...new Set(WINDOWS_SCRIPT.match(/\b[A-Z][A-Za-z]+-[A-Z][A-Za-z]+/g))].sort(), ['ConvertTo-Json', 'ForEach-Object', 'Get-Counter', 'Get-ItemProperty', 'Get-Process', 'Where-Object'].sort());
});
