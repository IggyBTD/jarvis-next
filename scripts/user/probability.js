// Normal, binomial and Poisson probabilities, and the inverse normal. from and to are both included. Pure: no imports, files or network.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const round = (x) => { const r = Number(x.toPrecision(10)); return r === 0 ? 0 : r; };
function num(name, { need = false, min = -Infinity, max = Infinity, whole = false, percent = false } = {}) {
  let t = arg(name), part = 1;
  if (percent && t?.endsWith('%')) { t = t.slice(0, -1).trim(); part = 100; }
  if (t === undefined) { if (need) throw new Error(`${name} is needed`); return undefined; }
  const v = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(t) ? Number(t) / part : NaN;
  if (!Number.isFinite(v)) throw new Error(`${name} must be a number, got "${t.slice(0, 40)}"`);
  if (v < min || v > max || (whole && !Number.isInteger(v))) throw new Error(`${name} must be ${whole ? 'a whole number' : 'a number'} ${max === Infinity ? `from ${min} up` : `from ${min} to ${max}`}`);
  return v;
}

// P(Z > x) for the standard normal, right to about 13 digits also far out in the tail
function upper(x) {
  if (x < 0) return 1 - upper(-x);
  const density = Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
  if (x < 3) { let term = x, sum = x; for (let k = 1; k < 200 && term > sum * 1e-17; k++) { term *= (x * x) / (2 * k + 1); sum += term; } return 0.5 - density * sum; }
  let f = 0; for (let k = 200; k > 0; k--) f = k / (x + f); // continued fraction
  return density / (x + f);
}
function inverse(p) { // z with P(Z < z) = p
  if (p === 0.5) return 0;
  const small = Math.min(p, 1 - p);
  let lo = 0, hi = 40;
  for (let i = 0; i < 200 && hi - lo > 0; i++) { const m = (lo + hi) / 2; if (m === lo || m === hi) break; if (upper(m) > small) lo = m; else hi = m; }
  return p < 0.5 ? -hi : hi;
}

function main() {
  const dist = arg('dist'), from = num('from'), to = num('to'), x = num('x');
  if (from !== undefined && to !== undefined && from > to) throw new Error('from must not be larger than to');
  if (dist === 'normal') {
    const mean = num('mean') ?? 0, sd = num('sd', { min: 0 }) ?? 1, area = num('area', { min: 0, max: 1, percent: true });
    if (sd === 0) throw new Error('sd must be larger than 0');
    const base = { dist, mean, sd };
    if (area !== undefined) {
      if (from !== undefined || to !== undefined || x !== undefined) throw new Error('give area alone, or from and to');
      if (area === 0 || area === 1) throw new Error('area must be between 0 and 1, neither of them included');
      const z = inverse(area); return { ...base, area_left: area, x: round(mean + sd * z), z: round(z) };
    }
    if (x !== undefined) throw new Error('a single value has probability 0 under a normal curve: give from, to or both');
    if (from === undefined && to === undefined) throw new Error('give from, to or both, or area for the inverse');
    const a = from === undefined ? -Infinity : (from - mean) / sd, b = to === undefined ? Infinity : (to - mean) / sd;
    const p = a === -Infinity ? upper(-b) : b === Infinity ? upper(a) : a > 0 ? upper(a) - upper(b) : b < 0 ? upper(-b) - upper(-a) : 1 - upper(-a) - upper(b);
    return { ...base, ...(from === undefined ? {} : { from, z_from: round(a) }), ...(to === undefined ? {} : { to, z_to: round(b) }), probability: round(p) };
  }
  if (dist !== 'binomial' && dist !== 'poisson') throw new Error('dist must be normal, binomial or poisson');
  if (arg('area') !== undefined) throw new Error('area is only for the normal distribution');
  const binomial = dist === 'binomial';
  const n = binomial ? num('n', { need: true, min: 0, max: 100000, whole: true }) : undefined, p = binomial ? num('p', { need: true, min: 0, max: 1, percent: true }) : undefined;
  const mean = binomial ? n * p : num('mean', { need: true, min: 0, max: 100000 }), top = binomial ? n : Math.ceil(mean + 60 + 40 * Math.sqrt(mean));
  // every term from the likeliest one outwards, so nothing underflows; divided by their sum, which is 1 in theory
  const mode = Math.min(top, Math.floor(binomial ? (n + 1) * p : mean)), w = new Float64Array(top + 1);
  w[mode] = 1;
  const up = (k) => (binomial ? ((n - k) / (k + 1)) * (p / (1 - p)) : mean / (k + 1)); // P(k+1) / P(k)
  for (let k = mode; k < top; k++) w[k + 1] = w[k] * (p === 1 ? 0 : up(k));
  for (let k = mode; k > 0; k--) w[k - 1] = up(k - 1) === 0 ? 0 : w[k] / up(k - 1);
  const add = (a, b) => { let s = 0; const v = w.slice(a, b + 1).sort(); for (const t of v) s += t; return s; };
  const all = add(0, top);
  const P = (a, b) => (a > b || b < 0 || a > top ? 0 : add(Math.max(0, a), Math.min(top, b)) / all);
  const base = { dist, ...(binomial ? { n, p } : {}), mean: round(mean), sd: round(Math.sqrt(binomial ? n * p * (1 - p) : mean)) };
  if (x !== undefined) {
    if (from !== undefined || to !== undefined) throw new Error('give x alone, or from and to');
    if (!Number.isInteger(x)) throw new Error('x must be a whole number');
    return { ...base, x, 'P(X=x)': round(P(x, x)), 'P(X<=x)': round(P(0, x)), 'P(X>=x)': round(P(x, top)) };
  }
  if (from === undefined && to === undefined) throw new Error('give x, or from, to or both');
  return { ...base, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }), probability: round(P(from === undefined ? 0 : Math.ceil(from), to === undefined ? top : Math.floor(to))) };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
