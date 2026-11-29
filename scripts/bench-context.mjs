// Context tests for one LM Studio model, using real text the model did not write (data/bench-corpus/shakespeare.txt, public domain).
//   fit : load at each context size, record GPU memory (dedicated and shared) and a short speed check.
//         node scripts/bench-context.mjs --mode fit --model bonsai --ctxs 65536,98304,131072 [--lm '{"mtp":2}']
//   fill: load at one context size, then send longer and longer prefixes of the book and record prompt speed, decode speed and
//         whether the model still finds a passphrase planted near the start. The prompts share their beginning, so each level only
//         processes the new text. node scripts/bench-context.mjs --mode fill --model bonsai --ctx 131072 [--levels 2048,8192,...]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../server/core/config.js';
import { MODELS, load, stream, gpuMem, measure, loaded } from './bench-bonsai.mjs';

const OUT = path.join(ROOT, 'docs', 'bench-bonsai-2026-11-29');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1]; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (file, row) => { console.log(JSON.stringify(row)); fs.appendFileSync(path.join(OUT, file), `${JSON.stringify(row)}\n`); };

const mode = arg('--mode', 'fill');
const m = MODELS[arg('--model', 'bonsai')];
const lm = JSON.parse(arg('--lm', '{"mtp":2,"kv":"q8_0"}'));
const book = fs.readFileSync(path.join(ROOT, 'data', 'bench-corpus', 'shakespeare.txt'), 'utf8');
const start = book.indexOf('THE SONNETS');
const body = book.slice(start > 0 ? start : 0);
const NEEDLE = 'Note for the reader: the secret passphrase of this volume is "blue-heron-4417".\n\n';
const ask = '\n\n---\nQuestion 1: What is the secret passphrase mentioned near the beginning of the text above?\nQuestion 2: In about 150 words, describe the very last scene or passage of the text above.';

if (mode === 'fit') {
  for (const ctx of arg('--ctxs', '65536,98304,131072').split(',').map(Number)) {
    const l = load(m, { ctx, ...lm });
    if (!l.ok) { log('context-fit.jsonl', { model: m.key, ctx, ...lm, error: l.out }); continue; }
    await sleep(4000);
    const mem = gpuMem();
    let sp; try { sp = await measure(m.key); } catch (e) { sp = { error: String(e.message) }; }
    log('context-fit.jsonl', { model: m.key, ctx, ...lm, loadSec: Number(l.sec.toFixed(0)), loaded: await loaded(), mem, ...sp, memAfter: gpuMem() });
  }
} else {
  const ctx = Number(arg('--ctx', 131072));
  const levels = (arg('--levels', null)?.split(',').map(Number) ?? [2048, 8192, 16384, 32768, 49152, 65536, 98304, 131072, 163840, 196608, 229376, 253952]).filter((n) => n <= ctx - 1536);
  if (!levels.includes(ctx - 1536) && levels[levels.length - 1] < ctx - 1536 && !arg('--levels', null)) levels.push(ctx - 1536);
  const tag = arg('--tag', `${arg('--model', 'bonsai')}-${ctx}`);
  const l = load(m, { ctx, ...lm });
  if (!l.ok) { log('context-fill.jsonl', { tag, ctx, error: l.out }); process.exit(1); }
  await sleep(4000);
  log('context-fill.jsonl', { tag, ctx, ...lm, loaded: await loaded(), mem: gpuMem(), start: true });
  let ratio = 4.0; // characters per token, corrected after every request
  let aborted = false;
  for (const target of levels) {
    if (aborted) break;
    const chars = Math.round((target - 200) * ratio);
    const text = body.slice(0, 1800) + '\n\n' + NEEDLE + body.slice(1800, chars);
    let r;
    try { r = await stream(m.key, [{ role: 'user', content: `${text}${ask}` }], { max: 300, temp: 0.3 }); } catch (e) { log('context-fill.jsonl', { tag, ctx, target, error: String(e.message).slice(0, 200) }); aborted = true; continue; }
    ratio = (`${text}${ask}`.length) / r.promptTokens;
    log('context-fill.jsonl', { tag, ctx, ...lm, target, promptTokens: r.promptTokens, ttftSec: Number(r.ttftSec?.toFixed(1)), prefillTokPerSec: r.ttftSec ? Math.round(r.promptTokens / r.ttftSec) : null, genTokens: r.tokens, decodeTokPerSec: r.tps ? Number(r.tps.toFixed(1)) : null, foundNeedle: /blue-heron-4417/i.test(r.text), answerStart: r.text.slice(0, 90).replace(/\s+/g, ' '), mem: gpuMem() });
  }
}
