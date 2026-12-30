// Arithmetic and geometric sequences: which one it is, the n-th term, the sum of n terms and to infinity, and which term a number is.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

function main() {
  const terms = (arg('terms') ?? '').split(/[\s,;]+/).filter(Boolean).map((t) => { const [a, b = '1'] = t.split('/'); const v = Number(a) / Number(b); if (!Number.isFinite(v)) throw new Error(`"${t}" is not a number`); return v; });
  // equal up to rounding: of the two values, and of the size of the terms they were made from, so that 1e-12 and 2e-12 differ
  const scale = Math.max(0, ...terms.map(Math.abs));
  const same = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b)) + 1e-14 * scale;
  let first = number('first', terms[0]), d = number('difference'), r = number('ratio');
  if (first === undefined) throw new Error('give the first terms, like 2,5,8, or first with difference or ratio');
  if (d !== undefined && r !== undefined) throw new Error('difference or ratio, not both');
  if (d === undefined && r === undefined) {
    if (terms.length < 3) throw new Error('at least three terms are needed to tell what kind it is');
    if (terms.slice(1).every((t, i) => same(t - terms[i], terms[1] - terms[0]))) d = terms[1] - terms[0];
    else if (terms.every((t) => t !== 0) && terms.slice(1).every((t, i) => same(t / terms[i], terms[1] / terms[0]))) r = terms[1] / terms[0];
    else {
      const rows = [terms]; while (rows.at(-1).length > 1 && !rows.at(-1).every((v) => same(v, rows.at(-1)[0]))) rows.push(rows.at(-1).slice(1).map((v, i) => v - rows.at(-1)[i]));
      return { kind: 'neither arithmetic nor geometric', differences: rows.slice(1).map((l) => l.map((v) => round(v))), ...(rows.at(-1).length > 1 ? { note: `the differences of level ${rows.length - 1} are equal: a polynomial of degree ${rows.length - 1}`, next: round(rows.reduce((s, l) => s + l.at(-1), 0)) } : {}) };
    }
  }
  const at = (n) => (d !== undefined ? first + (n - 1) * d : first * r ** (n - 1)), sum = (n) => (d !== undefined ? (n * (2 * first + (n - 1) * d)) / 2 : r === 1 ? n * first : (first * (r ** n - 1)) / (r - 1));
  const out = { kind: d !== undefined ? 'arithmetic' : 'geometric', first: round(first), ...(d !== undefined ? { difference: round(d) } : { ratio: round(r) }) };
  const n = number('n');
  if (n !== undefined) { if (!Number.isInteger(n) || n < 1) throw new Error('n must be a whole number from 1'); const v = [at(n), sum(n)]; if (!v.every(Number.isFinite)) throw new Error('the number is too large'); out.n = n; out.term = round(v[0]); out.sum = round(v[1]); }
  if (r !== undefined) out.sum_to_infinity = Math.abs(r) < 1 ? round(first / (1 - r)) : 'does not converge';
  const find = number('find');
  if (find !== undefined) {
    // k: where it would be, from the sizes alone when the ratio is negative. Terms 1 and 2 are tried too, for sequences that only repeat
    const k = d !== undefined ? (d ? (find - first) / d + 1 : NaN) : Math.log(Math.abs(find / first)) / Math.log(Math.abs(r)) + 1;
    const is = (w) => w >= 1 && Number.isFinite(w) && Math.abs(at(w) - find) <= 1e-9 * (d !== undefined ? Math.max(1, Math.abs(find)) : Math.abs(find));
    const w = [1, 2, Math.round(k)].find(is);
    out.position = w ?? 'not a term of it';
    if (w === undefined && k > 1 && Number.isFinite(k) && (d !== undefined || (r > 0 && find / first > 0))) out.passed_at_term = Math.ceil(k);
  }
  return out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
