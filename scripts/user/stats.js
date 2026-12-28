// Statistics of a list of numbers, and the regression line when a second list y is given. Pure: no imports, no files, no network.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const round = (x) => { const r = Number(x.toPrecision(12)); return r === 0 ? 0 : r; };
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

function list(name) {
  const text = arg(name);
  if (text === undefined) return null;
  // "1,5; 2,3" is the Spanish and French way: with semicolons a comma is the decimal point
  const parts = (text.includes(';') ? text.replace(/(\d),(?=\d)/g, '$1.').split(/[;\n]+/) : text.split(/[,\s]+/)).map((s) => s.trim()).filter(Boolean);
  return parts.map((s, i) => { const v = NUMBER.test(s) ? Number(s) : NaN; if (!Number.isFinite(v)) throw new Error(`${name}: item ${i + 1}, "${s.slice(0, 40)}", is not a number`); return v; });
}
const sum = (v) => { let s = 0, c = 0; for (const x of v) { const t = s + x; c += Math.abs(s) >= Math.abs(x) ? (s - t) + x : (x - t) + s; s = t; } return s + c; };
const median = (s) => { const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function main() {
  let data = list('data');
  const y = list('y'), freq = list('freq');
  if (!data?.length) throw new Error('data needs at least one number, like 3, 5, 8');
  if (y && freq) throw new Error('give y or freq, not both');
  if (y && y.length !== data.length) throw new Error(`data has ${data.length} numbers and y has ${y.length}: they must match`);
  if (freq) {
    if (freq.length !== data.length) throw new Error(`data has ${data.length} numbers and freq has ${freq.length}: they must match`);
    if (!freq.every((f) => Number.isInteger(f) && f >= 0)) throw new Error('freq must be whole numbers from 0 up');
    if (sum(freq) > 1e6 || sum(freq) < 1) throw new Error('the frequencies must add up to between 1 and 1000000');
    data = data.flatMap((x, i) => new Array(freq[i]).fill(x));
  }
  const n = data.length, mean = sum(data) / n, ss = sum(data.map((x) => (x - mean) ** 2)), s = [...data].sort((a, b) => a - b);
  const half = n >> 1, q1 = n > 1 ? median(s.slice(0, half)) : s[0], q3 = n > 1 ? median(s.slice(n - half)) : s[0], iqr = q3 - q1;
  const count = new Map(); s.forEach((x) => count.set(x, (count.get(x) ?? 0) + 1));
  const most = Math.max(...count.values()), mode = [...count].filter(([, c]) => c === most).map(([x]) => x);
  const out = {
    n, sum: round(sum(data)), mean: round(mean), median: round(median(s)), ...(most > 1 && mode.length <= 10 ? { mode } : {}), min: s[0], max: s[n - 1], range: round(s[n - 1] - s[0]),
    q1: round(q1), q3: round(q3), iqr: round(iqr), sd_population: round(Math.sqrt(ss / n)), sd_sample: n > 1 ? round(Math.sqrt(ss / (n - 1))) : null, variance_population: round(ss / n), variance_sample: n > 1 ? round(ss / (n - 1)) : null,
  };
  const odd = [...new Set(s.filter((x) => x < q1 - 1.5 * iqr || x > q3 + 1.5 * iqr))];
  if (odd.length) out.outliers = odd.slice(0, 20);
  if (!y) return { ...out, note: 'quartiles leave out the middle value, as IB and TI calculators do; outliers are over 1.5 IQR away' };
  const my = sum(y) / n, syy = sum(y.map((v) => (v - my) ** 2)), sxy = sum(data.map((x, i) => (x - mean) * (y[i] - my)));
  if (n < 2 || ss === 0) throw new Error('a line needs at least two different numbers in data');
  const slope = sxy / ss, intercept = my - slope * mean, r = syy === 0 ? null : Math.max(-1, Math.min(1, sxy / Math.sqrt(ss) / Math.sqrt(syy)));
  const b = round(intercept);
  return { n, mean_x: round(mean), mean_y: round(my), slope: round(slope), intercept: b, line: `y = ${round(slope)}x ${b < 0 ? '-' : '+'} ${Math.abs(b)}`, r: r === null ? null : round(r), r_squared: r === null ? null : round(r * r), sd_sample_x: out.sd_sample, sd_sample_y: round(Math.sqrt(syy / (n - 1))) };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
