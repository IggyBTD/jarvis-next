// How JARVIS says a sentence: which shade of the voice, how fast, and the light finishing of the sound. Pure functions, no native code.
import fs from 'node:fs';

const ROW = 510 * 256; // one voice in voices.bin: 510 rows (by sentence length) of 256 numbers: 0-127 colour of the voice, 128-255 its melody

// voices.bin with our own voices written over speakers nobody here uses. recipe: { slot: { tone: { speaker: weight }, melody: { speaker: weight } } }
export function blendVoices(src, dst, recipe, idOf) {
  const b = fs.readFileSync(src);
  const table = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const out = Float32Array.from(table);
  for (const [slot, { tone, melody }] of Object.entries(recipe)) {
    const to = idOf(slot) * ROW;
    if (to < 0) throw new Error(`no slot for the voice ${slot}`);
    for (const [weights, half] of [[tone, 0], [melody, 128]]) {
      const from = Object.entries(weights).map(([name, w]) => { const id = idOf(name); if (id < 0) throw new Error(`unknown voice ${name}`); return [id * ROW, w]; });
      const sum = from.reduce((a, [, w]) => a + w, 0);
      for (let r = 0; r < 510; r++) for (let i = half + r * 256; i < half + 128 + r * 256; i++) out[to + i] = from.reduce((a, [at, w]) => a + table[at + i] * w, 0) / sum;
    }
  }
  fs.writeFileSync(dst, Buffer.from(out.buffer));
}

// The shade and pace of one sentence. Kokoro gives every sentence of a voice the same key; a person does not.
export function deliver(text) {
  const t = String(text).trim();
  if (/\b(sorry|afraid|regret|apologi[sz]e|condolences|unfortunately)\b/i.test(t)) return { shade: 'low', pace: 0.92 };
  if (/\?["')\]]*$/.test(t)) return { shade: 'high', pace: 1 };
  if (/\b(warning|careful|danger|critical|immediately|urgent|at once)\b/i.test(t)) return { shade: 'high', pace: 1.04 };
  const words = t.split(/\s+/).length;
  if (/^good (morning|afternoon|evening)\b|^welcome\b/i.test(t)) return { shade: 'high', pace: 0.98 };
  if (words <= 4) return { shade: 'low', pace: 0.95 }; // the dry aside: "A bold strategy." "As you wish."
  return { shade: '', pace: words > 16 ? 1.03 : 1 };
}

// Nobody stops before "sir": the comma goes, the word stays.
export const spoken = (text) => String(text).replace(/,\s+(sir|monsieur|señor)\b(?=\s*(?:[.,;:!?…"')\]]|$))/gi, ' $1');

// The silences, set and not left to the model: none in front, a breath after the sentence by what ends it, and inside it a comma is a short
// stop, never a long one. (samples, rate, text) -> samples
const AFTER = { '?': 0.42, '!': 0.36, ':': 0.24, ';': 0.22, ',': 0.16 }; // s; a full stop: 0.38, after a short one 0.3
export function breathe(samples, rate, text) {
  const win = Math.round(rate * 0.01), quiet = [];
  let top = 0;
  for (const v of samples) top = Math.max(top, Math.abs(v));
  if (!top) return samples;
  const n = Math.ceil(samples.length / win);
  for (let w = 0; w < n; w++) { let m = 0; for (let i = w * win; i < Math.min(samples.length, (w + 1) * win); i++) m = Math.max(m, Math.abs(samples[i])); quiet.push(m < top * 0.02); }
  const first = quiet.indexOf(false), last = quiet.lastIndexOf(false);
  const keep = [], from = Math.max(0, first - 3), to = Math.min(n, last + 7); // the soft start and the tail of the last sound stay
  for (let w = from; w < to;) {
    if (!quiet[w]) { keep.push([w, w + 1]); w += 1; continue; }
    let e = w; while (e < to && quiet[e]) e += 1;
    const len = e - w, most = len > 45 ? 36 : 20; // 10 ms each: between two sentences 360 ms, at a comma 200
    if (len <= most) keep.push([w, e]); else { const half = Math.floor(most / 2); keep.push([w, w + half], [e - (most - half), e]); }
    w = e;
  }
  const t = String(text).trim().replace(/["')\]]+$/, ''), rest = Math.round(rate * (AFTER[t.at(-1)] ?? (t.split(/\s+/).length <= 3 ? 0.3 : 0.38)));
  const out = new Float32Array(keep.reduce((a, [s, e]) => a + Math.min(samples.length, e * win) - s * win, 0) + rest);
  let at = 0;
  for (const [s, e] of keep) { const part = samples.subarray(s * win, Math.min(samples.length, e * win)); out.set(part, at); at += part.length; }
  return out;
}

// RBJ biquads, run in place.
function biquad(x, rate, type, f, gain = 0, q = 0.707) {
  const A = 10 ** (gain / 40); const w = 2 * Math.PI * f / rate; const c = Math.cos(w); const al = Math.sin(w) / (2 * q); const s = 2 * Math.sqrt(A) * al;
  const [b0, b1, b2, a0, a1, a2] = {
    highpass: [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al],
    peak: [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A],
    lowshelf: [A * (A + 1 - (A - 1) * c + s), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - s), A + 1 + (A - 1) * c + s, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - s],
  }[type];
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i]; const y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
}

// Gentle: rumble out, a little warmth and presence, 2:1 compression, four faint early reflections of a small room, one loudness for all.
export function finish(samples, rate = 24000) {
  const x = Float32Array.from(samples);
  biquad(x, rate, 'highpass', 70);
  biquad(x, rate, 'lowshelf', 180, 1.5);
  biquad(x, rate, 'peak', 3200, 2.5, 0.9);
  const up = Math.exp(-1 / (rate * 0.008)); const down = Math.exp(-1 / (rate * 0.12)); let env = 0;
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); env = a > env ? up * env + (1 - up) * a : down * env + (1 - down) * a; if (env > 0.08) x[i] *= Math.sqrt(0.08 / env); }
  const wet = Float32Array.from(x); biquad(wet, rate, 'highpass', 250);
  for (const [ms, g] of [[11, 0.06], [17, -0.045], [27, 0.035], [41, -0.025]]) { const d = Math.round(ms * rate / 1000); for (let i = x.length - 1; i >= d; i--) x[i] += g * wet[i - d]; }
  let sum = 0; let n = 0; let top = 0;
  for (const v of x) { const a = Math.abs(v); if (a > 0.01) { sum += v * v; n += 1; } if (a > top) top = a; }
  const g = n ? Math.min(0.1 / Math.sqrt(sum / n), 0.95 / top) : 1; // -20 dBFS while speaking, never clipping
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}
