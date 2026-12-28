// Harmonic mixing: a key as Camelot code and name, the keys that go with it, and how two tracks fit in key and tempo.
// Pure: no imports, no files, no network.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const round = (x, d = 2) => { const r = Number(x.toFixed(d)); return r === 0 ? 0 : r; };
const NAMES = { B: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'], A: ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'] };
const mod = (a, b) => ((a % b) + b) % b;
// one step round the wheel is a fifth (7 semitones); 8B is C major and 8A its relative, A minor
const numberOf = (pitch, side) => mod(7 * (side === 'B' ? pitch : pitch + 3) + 7, 12) + 1;
const pitchOf = ({ n, side }) => mod(7 * (n - 8) - (side === 'B' ? 0 : 3), 12);
const code = (k) => `${k.n}${k.side}`;
const name = (k) => NAMES[k.side][pitchOf(k)];

function key(label, text) {
  const t = text.replace(/♯/g, '#').replace(/♭/g, 'b').trim();
  let m = /^(1[0-2]|0?[1-9])\s*([ABab])$/.exec(t);
  if (m) return { n: Number(m[1]), side: m[2].toUpperCase() };
  m = /^(1[0-2]|0?[1-9])\s*([dm])$/i.exec(t); // Open Key: 1d is C, 1m is Am
  if (m) return { n: mod(Number(m[1]) + 6, 12) + 1, side: m[2].toLowerCase() === 'd' ? 'B' : 'A' };
  m = /^([A-Ga-g])\s*(#|b|sharp|flat)?\s*(M|m|maj(?:or)?|min(?:or)?)?$/.exec(t) ?? /^([A-G])\s*(#|b|sharp|flat)?\s*(major|minor|maj|min)$/i.exec(t);
  if (!m) throw new Error(`${label}: "${text.slice(0, 30)}" is not a key, write it like Am, F#m, Eb or 8A`);
  const minor = m[3] && (m[3] === 'm' || /^min/i.test(m[3])), step = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()];
  const pitch = mod(step + (/^(#|sharp)$/i.test(m[2] ?? '') ? 1 : m[2] ? -1 : 0), 12), side = minor ? 'A' : 'B';
  return { n: numberOf(pitch, side), side };
}
function bpm(label) {
  const t = arg(label);
  if (t === undefined) return undefined;
  const v = /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : NaN;
  if (!(v >= 20 && v <= 400)) throw new Error(`${label} must be a tempo from 20 to 400`);
  return v;
}
const near = (k, d, side = k.side) => ({ n: mod(k.n - 1 + d, 12) + 1, side });
const label = (k) => `${code(k)} ${name(k)}`;

function main() {
  const [ka, kb] = [arg('key'), arg('key2')], a = ka && key('key', ka), b = kb && key('key2', kb), ta = bpm('bpm'), tb = bpm('bpm2');
  if (!a && !ta) throw new Error('give key, or bpm and bpm2, or all four');
  if (b && !a) throw new Error('key2 needs key as well');
  if ((ta === undefined) !== (tb === undefined) && (tb !== undefined || !a)) throw new Error('give both bpm and bpm2');
  const out = {}, other = a && (a.side === 'A' ? 'B' : 'A');
  if (a) out.key = label(a);
  if (a && !b) out.mixes_with = { same: label(a), relative: label(near(a, 0, other)), one_up: label(near(a, 1)), one_down: label(near(a, -1)), energy_boost: label(near(a, 7)) };
  if (b) {
    const d = mod(b.n - a.n, 12), same = a.side === b.side;
    const fit = d === 0 ? (same ? 'the same key' : 'relative major and minor') : same && (d === 1 || d === 11) ? 'next to each other on the wheel' : same && d === 7 ? 'energy boost: up a semitone, for a quick switch, not a long blend' : same && d === 2 ? 'energy boost: up a whole tone, for a quick switch, not a long blend' : !same && (d === 1 || d === 11) ? 'diagonal: often works, listen first' : 'keys clash';
    out.key2 = label(b); out.key_fit = fit; out.compatible = d === 0 || (same && (d === 1 || d === 11));
    // the smallest key shift of the second track that lands on the first one's key, its neighbours or its relative
    if (!out.compatible) { const good = [a, near(a, 1), near(a, -1), near(a, 0, other)].map(code); out.shift_track_2_semitones = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].find((s) => good.includes(code(near(b, 7 * s)))); }
  }
  if (tb !== undefined) {
    // the second track at its own, double or half tempo, whichever is closest to the first
    const [times, eff] = [[1, tb], [2, tb * 2], [0.5, tb / 2]].reduce((m, x) => (Math.abs(Math.log(ta / x[1])) < Math.abs(Math.log(ta / m[1])) - 1e-12 ? x : m));
    const ratio = ta / eff;
    out.bpm = ta; out.bpm2 = tb; out.tempo_change_of_track_2 = `${ratio > 1 ? '+' : ''}${round((ratio - 1) * 100)}%`;
    if (times !== 1) out.counted_as = `${round(eff)} (${times === 2 ? 'double' : 'half'} time)`;
    out.pitch_change_without_key_lock = `${round(12 * Math.log2(ratio))} semitones`;
    out.within_6_percent = Math.abs(ratio - 1) <= 0.06;
  }
  return out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
