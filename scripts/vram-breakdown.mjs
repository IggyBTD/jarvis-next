// Where the video memory goes while a model is loaded in LM Studio (NEXT.md item 2: Bonsai takes about 15.6 GB, its file is about 7).
// It only looks: it never loads, unloads or changes a model. The client that knows LM Studio's address (server/core/llm-client.js) gets
// a fetch here that refuses everything but GET. The rest is read from disk (file sizes, LM Studio's saved load settings) and, on
// Windows, from the graphics counters.
// Run on the PC, with the model loaded:  node scripts/vram-breakdown.mjs [--models <LM Studio models folder>]
// All sizes are GiB (1024 x 1024 x 1024), as Task Manager and the measurements in docs/decisions.md L-09 count, unless GB is written.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../server/core/config.js';
import { createLlmClient } from '../server/core/llm-client.js';
import { runProgram } from '../agent/registry/common.js';
import { isMain } from '../shared/util.js';

const GiB = 2 ** 30;
// docs/decisions.md L-09, measured on this PC on 2026-12-25 with Bonsai: video memory in use at each context size
export const L09 = { points: [[8192, 10.2], [32768, 11.1], [65536, 12.4], [98304, 13.6]], vision: 1.2, cache: 'q8_0' };
const BITS = { f32: 32, f16: 16, q8_0: 8.5, q4_0: 4.5 }; // bits for one stored number (llama.cpp's block formats)
export const perToken = (points = L09.points) => { const [a, b] = [points[0], points.at(-1)]; return (b[1] - a[1]) / (b[0] - a[0]); };

// ---- what LM Studio says -------------------------------------------------------------------------------------------------------------
// The loaded models out of LM Studio's own list (GET /api/v1/models), with every setting it gives.
export const loadedModels = (json) => (json?.models ?? []).flatMap((m) => (m.loaded_instances ?? []).map((i) => ({
  key: String(m.key), type: m.type ?? null, sizeBytes: m.size_bytes ?? null, vision: !!m.capabilities?.vision, context: i.config?.context_length ?? null, config: i.config ?? {},
})));
export async function askLmStudio({ config, fetchImpl = fetch }) {
  let list = null;
  const readOnly = async (url, init = {}) => {
    if (init.method && init.method !== 'GET') throw new Error('this tool only reads');
    const res = await fetchImpl(url, init);
    if (res.ok && String(url).endsWith('/api/v1/models')) list = await res.clone().json();
    return res;
  };
  try { await createLlmClient({ config, fetchImpl: readOnly }).listModels(); } catch (e) { if (!list) return { error: `LM Studio's model list could not be read (${e.cause?.code ?? e.message}). Is it running, with its server on?` }; }
  return { loaded: loadedModels(list) };
}

// ---- what is on the disk -------------------------------------------------------------------------------------------------------------
const plain = (s) => s.toLowerCase().replace(/-gguf$/, '');
const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
const isVisionFile = (f) => /mmproj/i.test(f);
// The files of a model: the folder <publisher>/<name>-GGUF whose name is the model's key. Null when it is not there, or not certain.
export function modelFiles(root, key) {
  const name = plain(key.split('/').at(-1));
  const hits = dirs(root).flatMap((p) => dirs(path.join(root, p)).filter((r) => plain(r) === name).map((r) => path.join(root, p, r)));
  if (hits.length !== 1) return null;
  const files = fs.readdirSync(hits[0]).filter((f) => /\.gguf$/i.test(f)).map((f) => ({ name: f, bytes: fs.statSync(path.join(hits[0], f)).size }));
  const main = files.filter((f) => !isVisionFile(f.name));
  // more than one: parts of one model (-00001-of-00003) belong together, different sizes of it do not
  if (!main.length || (main.length > 1 && !main.every((f) => /-\d{5}-of-\d{5}\.gguf$/i.test(f.name)))) return null;
  const vision = files.filter((f) => isVisionFile(f.name));
  return { folder: hits[0], weights: main.reduce((n, f) => n + f.bytes, 0), vision: vision.length ? Math.max(...vision.map((f) => f.bytes)) : null, names: main.map((f) => f.name) };
}
// The load settings LM Studio has saved for a model file. The list above does not give the cache type, so this is the best there is.
export function savedSettings(json) {
  const f = Object.fromEntries((json?.load?.fields ?? []).map((x) => [x.key.replace(/^llm\.load\.(llama\.)?/, ''), x.value]));
  const type = (v) => (v === undefined ? null : typeof v === 'string' ? v : v?.checked ? v.value : 'f16');
  return { cacheK: type(f.kCacheQuantizationType), cacheV: type(f.vCacheQuantizationType), flash: f.flashAttention ?? null, batch: f.evalBatchSize ?? null, parallel: f.numParallelSessions ?? null, draft: f['speculativeDecoding.draftMtp'] ?? null, context: f.contextLength ?? null };
}
function readSettings(configRoot, files) {
  const [publisher, repo] = files.folder.split(path.sep).slice(-2);
  try { return savedSettings(JSON.parse(fs.readFileSync(path.join(configRoot, publisher, repo, `${files.names[0]}.json`), 'utf8'))); } catch { return null; }
}

// ---- what Windows says ---------------------------------------------------------------------------------------------------------------
const COUNTERS = ['Adapter', 'Process'].flatMap((w) => ['Dedicated', 'Shared'].map((k) => `'\\GPU ${w} Memory(*)\\${k} Usage'`)).join(',');
// Only reads: the counters, the names of the processes and the size of the cards (registry). A counter that is gone meanwhile is left out.
export const WINDOWS_SCRIPT = `$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8;
$c=@((Get-Counter -Counter ${COUNTERS}).CounterSamples | ForEach-Object { @{ path=[string]$_.Path; value=[double]$_.CookedValue } });
$p=@(Get-Process | ForEach-Object { @{ id=$_.Id; name=[string]$_.ProcessName } });
$g=@(Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' | Where-Object { $_.'HardwareInformation.qwMemorySize' } | ForEach-Object { @{ name=[string]$_.DriverDesc; bytes=[double]$_.'HardwareInformation.qwMemorySize' } });
@{ counters=$c; processes=$p; cards=$g } | ConvertTo-Json -Compress -Depth 4`;

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []); // PowerShell writes a list of one as the thing itself
// { cards: [{ name, bytes }], adapters: [{ id, dedicated, shared, processes: [{ pid, name, dedicated, shared }] }] }, in bytes
export function parseWindows(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  const names = new Map(list(j.processes).map((p) => [Number(p.id), p.name]));
  const adapters = new Map();
  const adapter = (id) => { if (!adapters.has(id)) adapters.set(id, { id, dedicated: null, shared: null, processes: new Map() }); return adapters.get(id); };
  for (const { path: at, value } of list(j.counters)) {
    const m = /gpu (adapter|process) memory\((?:pid_(\d+)_)?(luid_0x[0-9a-f]+_0x[0-9a-f]+)[^)]*\)\\(dedicated|shared) usage$/i.exec(at ?? '');
    if (!m || !Number.isFinite(value)) continue;
    const a = adapter(m[3].toLowerCase()), kind = m[4].toLowerCase();
    if (m[1].toLowerCase() === 'adapter') { a[kind] = (a[kind] ?? 0) + value; continue; }
    const pid = Number(m[2]);
    if (!a.processes.has(pid)) a.processes.set(pid, { pid, name: names.get(pid) ?? 'unknown', dedicated: 0, shared: 0 });
    a.processes.get(pid)[kind] += value;
  }
  if (!adapters.size) return null;
  return { cards: list(j.cards), adapters: [...adapters.values()].map((a) => ({ ...a, processes: [...a.processes.values()].sort((x, y) => sum(y) - sum(x)) })) };
}
const sum = (x) => (x.dedicated ?? 0) + (x.shared ?? 0);
const MODEL_PROCESS = /llama|lm[ _-]?studio|^lms$/i;
// The card the model is on: the one where LM Studio's biggest process has most memory; with no such process, the one with most in use.
export function cardOf(win) {
  const all = (win?.adapters ?? []).map((a) => ({ a, model: a.processes.find((p) => MODEL_PROCESS.test(p.name)) ?? null }));
  const best = all.sort((x, y) => (y.model ? sum(y.model) : 0) - (x.model ? sum(x.model) : 0) || sum(y.a) - sum(x.a))[0];
  // under half a GiB it is LM Studio's own window, not a model
  return best ? { adapter: best.a, model: best.model && sum(best.model) > GiB / 2 ? best.model : null } : null;
}

// ---- the sum -------------------------------------------------------------------------------------------------------------------------
// One loaded model, in GiB. files: modelFiles(); settings: savedSettings(); measured: what its process holds. Null is "not known".
export function breakdown({ model, files = null, settings = null, measured = null }) {
  const notes = [];
  const hasVision = model.vision && files?.vision !== null; // LM Studio uses the vision file when it is beside the model
  const vision = hasVision ? L09.vision : 0;
  let weights = files ? files.weights / GiB : null;
  if (weights === null && model.sizeBytes) {
    weights = model.sizeBytes / GiB;
    notes.push(`The model's own file was not found, so its size is the one LM Studio gives${hasVision ? ', which has the vision file in it: the vision part is then partly counted twice' : ''}.`);
  }
  let context = null;
  if (!/bonsai.*27b/i.test(model.key)) notes.push('The context was only ever measured on Bonsai 27B (L-09), so for this model it stays in what is not explained.');
  else if (!model.context) notes.push('LM Studio did not say how large the context is.');
  else {
    const [k, v] = [settings?.cacheK ?? L09.cache, settings?.cacheV ?? L09.cache];
    if (!settings?.cacheK || !settings?.cacheV) notes.push(`The cache type could not be read; ${L09.cache} is assumed, as in the measurements.`);
    if (!BITS[k] || !BITS[v]) notes.push(`The cache type ${k}/${v} is not one this tool knows, so the context is not estimated.`);
    else context = model.context * perToken() * ((BITS[k] + BITS[v]) / (2 * BITS[L09.cache]));
  }
  const known = (weights ?? 0) + (context ?? 0) + vision;
  return { weights, context, vision, known, measured, rest: measured === null ? null : measured - known, notes };
}

// ---- the report ----------------------------------------------------------------------------------------------------------------------
const g = (n) => (n === null || n === undefined ? 'not known' : `${n.toFixed(2)} GiB`);
const row = (label, value, how = '') => `  ${label.padEnd(34)}${value.padStart(11)}${how && `   ${how}`}`;
export function report({ lm, models = [], win = null, winError = null }) {
  const out = ['Video memory, read only. Nothing was loaded, unloaded or changed.', ''];
  const card = cardOf(win);
  for (const { model, files, settings } of models) {
    out.push(`Loaded in LM Studio: ${model.key}`);
    out.push(row('Context', model.context ? `${model.context}` : 'not known', 'tokens, from LM Studio'));
    if (model.sizeBytes) out.push(row('Size LM Studio gives', g(model.sizeBytes / GiB), 'read; with the vision file, when there is one'));
    out.push(files ? row('Model file', g(files.weights / GiB), 'read from disk') : '  The model file could not be found (see --models), so its size was not read.');
    if (files?.vision) out.push(row('Vision file', g(files.vision / GiB), 'read from disk'));
    const told = Object.entries(model.config).filter(([k, v]) => k !== 'context_length' && typeof v !== 'object');
    if (told.length) out.push(`  Loaded with: ${told.map(([k, v]) => `${k} ${v}`).join(', ')}`);
    out.push(settings ? `  Saved load settings (LM Studio uses them unless a load says otherwise): cache ${settings.cacheK ?? '?'}/${settings.cacheV ?? '?'}, flash attention ${settings.flash ?? '?'}, batch ${settings.batch ?? '?'}, parallel ${settings.parallel ?? '?'}, MTP draft ${settings.draft ?? '?'}`
      : '  LM Studio\'s saved load settings for this model could not be read.');
    out.push('');
  }
  if (lm?.error) out.push(lm.error, '');
  else if (!models.length) out.push('No model is loaded in LM Studio. Send JARVIS a message first (that loads it), then run this again.', '');

  if (!card) out.push(`Video memory in use could not be read: ${winError ?? 'Windows gave no graphics counters'}.`, '');
  else {
    const { adapter, model } = card;
    const total = win.cards.length ? Math.max(...win.cards.map((c) => c.bytes)) : null; // the largest is the discrete one
    out.push('The card the model is on, as Windows counts it now:');
    out.push(row('In use on the card', adapter.dedicated === null ? 'not read' : g(adapter.dedicated / GiB), adapter.dedicated === null ? '' : `${(adapter.dedicated / 1e9).toFixed(1)} GB in units of 1000${total ? `; the largest card here has ${g(total / GiB)}` : ''}`));
    out.push(row('Spilled into ordinary memory', adapter.shared === null ? 'not read' : g(adapter.shared / GiB), 'Windows calls it shared; it is slower'));
    if (!adapter.processes.length) out.push('  Windows gave no numbers per process.');
    else {
      out.push('  Per process (card + shared):');
      for (const p of adapter.processes.filter((x) => sum(x) >= 0.05 * GiB).slice(0, 12)) out.push(row(`  ${p.name} (${p.pid})`, g(sum(p) / GiB), p === model ? 'the model' : ''));
      const gap = adapter.dedicated === null ? null : (adapter.dedicated - adapter.processes.reduce((n, p) => n + p.dedicated, 0)) / GiB;
      if (gap !== null) out.push(row('  On no process\'s account', g(gap), 'can be below zero: windows shared by two processes count twice'));
    }
    out.push('');
    if (!model) out.push('No process of LM Studio holds a model\'s worth of video memory, so the model\'s own share was not read.', '');
  }

  const llms = models.filter((m) => m.model.type !== 'embedding');
  if (llms.length > 1) out.push('More than one model is loaded. Unload the others in LM Studio and run this again: their shares cannot be told apart.');
  else if (llms.length) {
    const b = breakdown({ ...llms[0], measured: card?.model ? sum(card.model) / GiB : null });
    out.push('Where the model\'s share goes. ESTIMATES, from the file and the measurements of 25 December 2026 (decisions.md L-09):');
    out.push(row('Weights', g(b.weights), 'estimate: the size of the file, all of it on the card'));
    out.push(row('Context', g(b.context), `estimate: ${(perToken() * 32768).toFixed(2)} GiB for every 32K at ${L09.cache}, all of it taken at load`));
    out.push(row('Vision', g(b.vision), b.vision ? 'estimate: 1.2 GiB in L-09, file and working memory' : 'none loaded'));
    out.push(row('Together', g(b.known), 'estimate'));
    out.push(row('The model\'s process holds', b.measured === null ? 'not read' : g(b.measured), b.measured === null ? '' : 'read from Windows'));
    out.push(row('Not explained', b.rest === null ? 'not known' : g(b.rest), 'working buffers, the MTP draft, and whatever the estimates miss'));
    out.push(...b.notes.map((n) => `  ${n}`));
  }
  return out.join('\n').trimEnd();
}

if (isMain(import.meta.url)) {
  const at = process.argv.indexOf('--models');
  const home = path.join(os.homedir(), '.lmstudio');
  const root = at > 0 && process.argv[at + 1] ? path.resolve(process.argv[at + 1]) : path.join(home, 'models');
  const lm = await askLmStudio({ config: loadConfig({ only: ['models.json'] }).models });
  const models = (lm.loaded ?? []).map((model) => { const files = modelFiles(root, model.key); return { model, files, settings: files && readSettings(path.join(home, '.internal', 'user-concrete-model-default-config'), files) }; });
  let win = null, winError = null;
  if (process.platform !== 'win32') winError = 'the counters are only on Windows';
  else {
    try {
      const r = await runProgram({ file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT], timeoutMs: 60_000 });
      win = parseWindows(r.stdout);
      if (!win) winError = r.stderr.trim().split('\n')[0] || 'Windows gave no graphics counters (their names are translated on a Windows that is not in English)';
    } catch (e) { winError = e.message; }
  }
  console.log(report({ lm, models, win, winError }));
}
