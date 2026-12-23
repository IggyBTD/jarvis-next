// Speed sweep for one LM Studio model: loads each variant, measures decode tokens/s (streamed, real counts) and prompt speed.
//   node scripts/bench-bonsai.mjs --model bonsai --variants '[{"tag":"mtp2","mtp":2},{"tag":"mtp3","mtp":3}]' [--ctx 49152] [--runtime <name>] [--out file.jsonl]
// A variant: { tag, mtp (0 = off), mtpProb, kv ('f16'|'q8_0'|'q4_0'), fa (bool), batch, parallel, ctx, gpu ('max'|0..1), runtime, temp }.
// Load settings that `lms load` has no flag for (KV type, flash attention, batch) go into LM Studio's remembered per-model config,
// the same way bench-speed.js does. Originals are in docs/bench-bonsai-2026-11-29/backup/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from '../server/core/config.js';

const CFG = path.join(os.homedir(), '.lmstudio', '.internal', 'user-concrete-model-default-config');
const LMS = path.join(os.homedir(), '.lmstudio', 'bin', 'lms.exe');
export const MODELS = {
  bonsai: { key: 'ternary-bonsai-2.5-27b', cfg: 'prism-ml/Ternary-Bonsai-2.5-27B-GGUF/Ternary-Bonsai-2.5-27B-Q2_0-mtp.gguf.json' },
  'bonsai-text': { key: 'ternary-bonsai-2.5-27b-text', cfg: 'prism-ml/Ternary-Bonsai-2.5-27B-text-GGUF/Ternary-Bonsai-2.5-27B-Q2_0-mtp.gguf.json' },
  qwen: { key: 'qwen3.8-27b-text', cfg: 'unsloth/Qwen3.8-27B-text-GGUF/Qwen3.8-27B-UD-Q3_K_XL.gguf.json' },
};
const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1]; };
const run = (cmd, args, t = 300_000) => spawnSync(cmd, args, { encoding: 'utf8', timeout: t });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Writes the load fields LM Studio reads at load time. Starts from the 27B's own saved config so every other field stays as it is.
export function writeConfig(m, v) {
  const file = path.join(CFG, m.cfg);
  const seed = fs.existsSync(file) ? file : path.join(CFG, 'unsloth/Qwen3.8-27B-GGUF/Qwen3.8-27B-UD-Q3_K_XL.gguf.json');
  const cfg = JSON.parse(fs.readFileSync(seed, 'utf8'));
  cfg.operation = { fields: [{ key: 'llm.prediction.reasoning.budgetTokens', value: { checked: false, value: 1024 } }] }; // no stored sampling: requests carry their own
  const set = (key, value) => { const f = cfg.load.fields.find((x) => x.key === key); if (f) f.value = value; else cfg.load.fields.push({ key, value }); };
  const kv = v.kv ?? 'q8_0';
  for (const k of ['kCacheQuantizationType', 'vCacheQuantizationType']) set(`llm.load.llama.${k}`, { checked: kv !== 'f16', value: kv === 'f16' ? 'f16' : kv });
  set('llm.load.llama.flashAttention', v.fa ?? true);
  set('llm.load.llama.evalBatchSize', v.batch ?? 512);
  cfg.load.fields = cfg.load.fields.filter((x) => x.key !== 'llm.load.llama.physicalBatchSize'); // unset = LM Studio's default (512)
  if (v.ubatch) set('llm.load.llama.physicalBatchSize', v.ubatch);
  set('llm.load.numParallelSessions', v.parallel ?? 1);
  set('llm.load.contextLength', v.ctx);
  set('llm.load.llama.speculativeDecoding.draftMtp', (v.mtp ?? 0) > 0);
  set('llm.load.llama.speculativeDecoding.draftMaxTokens', v.mtp || 2);
  set('llm.load.llama.speculativeDecoding.draftMinContinueProbability', v.mtpProb ?? 0);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
}

export function load(m, v) {
  run(LMS, ['unload', '--all']);
  if (v.runtime) run(LMS, ['runtime', 'select', v.runtime]);
  writeConfig(m, v);
  const t0 = Date.now();
  const r = run(LMS, ['load', m.key, '--context-length', String(v.ctx), '--gpu', String(v.gpu ?? 'max'), '--parallel', String(v.parallel ?? 1), '-y',
    ...((v.mtp ?? 0) > 0 ? ['--speculative-draft-mtp', '--speculative-draft-max-tokens', String(v.mtp), ...(v.mtpProb ? ['--speculative-draft-min-continue-probability', String(v.mtpProb)] : [])] : ['--no-speculative-draft-mtp'])]);
  const out = `${r.stdout}${r.stderr}`.split(/[\r\n]+/).filter((l) => !/^\S*Loading/.test(l)).slice(-3).join(' ').trim();
  return { ok: r.status === 0, sec: (Date.now() - t0) / 1000, out };
}

// What LM Studio reports as loaded: `type` is vlm when the vision file is in use (two folders match the key `ternary-bonsai-2.5-27b`, so check).
export const loaded = async () => (await fetch('http://127.0.0.1:1234/api/v0/models').then((r) => r.json()).then((j) => j.data).catch(() => [])).filter((x) => x.state === 'loaded').map((x) => `${x.id}:${x.type}:${x.loaded_context_length}`).join(',');

export const gpuMem = () => {
  const r = run('powershell', ['-NoProfile', '-Command', "(Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage','\\GPU Adapter Memory(*)\\Shared Usage').CounterSamples | Where-Object { $_.CookedValue -gt 0.5GB } | ForEach-Object { $_.Path.Split('\\')[-1] + '=' + [math]::Round($_.CookedValue/1GB,2) }"]);
  return r.stdout.trim().replace(/\r?\n/g, ' ');
};

// One streamed request. Decode speed = (tokens - 1) / (last token time - first token time); the first token is prompt processing.
export async function stream(model, messages, { max = 300, temp = 0.3, extra = {} } = {}) {
  const t0 = Date.now();
  const res = await fetch('http://127.0.0.1:1234/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages, max_tokens: max, temperature: temp, top_p: 0.95, top_k: 20, stream: true, stream_options: { include_usage: true }, reasoning_effort: 'none', ...extra }) });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  let tFirst = 0, tLast = 0, usage = null, buf = '', text = '';
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const ev = buf.slice(0, i); buf = buf.slice(i + 2);
      if (!ev.startsWith('data:') || ev.includes('[DONE]')) continue;
      let j; try { j = JSON.parse(ev.slice(5)); } catch { continue; }
      if (j.usage) usage = j.usage;
      const d = j.choices?.[0]?.delta;
      if (d?.content || d?.reasoning_content) { text += d.content ?? ''; if (!tFirst) tFirst = Date.now(); tLast = Date.now(); }
    }
  }
  const n = usage?.completion_tokens ?? 0;
  return { promptTokens: usage?.prompt_tokens ?? 0, tokens: n, ttftSec: tFirst ? (tFirst - t0) / 1000 : null, tps: n > 1 && tLast > tFirst ? (n - 1) / ((tLast - tFirst) / 1000) : null, text };
}

const PROMPTS = [
  'Write a JavaScript function that debounces another function, with a short explanation.',
  'Write a Python class for a bounded queue with put, get and a size property. Add short comments.',
  'Explain in detail how a binary heap works and write insert and extractMin in JavaScript.',
  'Write a SQL schema for a calendar app (users, events, attendees) and three example queries.',
];
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

export async function measure(model, { reps = 1 } = {}) {
  await stream(model, [{ role: 'user', content: 'Say hi.' }], { max: 8 }); // warm-up, not counted
  const tps = [];
  for (let r = 0; r < reps; r++) for (const q of PROMPTS) { const x = await stream(model, [{ role: 'user', content: q }], { max: 300 }); if (x.tps) tps.push(x.tps); }
  const words = ['harbor', 'copper', 'meadow', 'signal', 'lantern', 'quartz', 'timber', 'ripple', 'summit', 'canyon'];
  const lines = []; for (let i = 0; i < 400; i++) lines.push(`Log ${i + (Date.now() % 997)}: the ${words[i % 10]} unit number ${(i * 7919) % 10007} reported status ${words[(i * 3) % 10]} at shift ${i % 24}.`);
  const p = await stream(model, [{ role: 'user', content: `${lines.join('\n')}\n\nHow many log lines are there? Answer with one number.` }], { max: 12 });
  return { tps: Number(median(tps).toFixed(1)), tpsMean: Number((tps.reduce((s, x) => s + x, 0) / tps.length).toFixed(1)), tpsAll: tps.map((x) => Number(x.toFixed(1))), promptTokens: p.promptTokens, promptTokPerSec: p.ttftSec ? Math.round(p.promptTokens / p.ttftSec) : null };
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const m = MODELS[arg('--model', 'bonsai')];
  const base = { ctx: Number(arg('--ctx', 49152)), runtime: arg('--runtime', undefined) };
  const variants = JSON.parse(arg('--variants', '[{"tag":"default","mtp":2}]'));
  const out = path.join(ROOT, 'docs', 'bench-bonsai-2026-11-29', arg('--out', 'speed.jsonl'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  for (const v0 of variants) {
    const v = { ...base, ...v0 };
    const l = load(m, v);
    if (!l.ok) { const row = { ...v, error: l.out }; console.log(JSON.stringify(row)); fs.appendFileSync(out, `${JSON.stringify(row)}\n`); continue; }
    await sleep(3000);
    const mem = gpuMem();
    let row;
    try { row = { model: m.key, ...v, loadSec: Number(l.sec.toFixed(0)), loaded: await loaded(), ...(await measure(m.key, { reps: Number(arg('--reps', 1)) })), mem, memAfter: gpuMem() }; } catch (e) { row = { model: m.key, ...v, error: String(e.message) }; }
    console.log(JSON.stringify(row));
    fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
  }
}
