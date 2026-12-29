// The profit of several option (and share) positions at expiry: cost, break-even prices, largest gain and loss. Exact, since it is made of straight lines.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

function leg(source) {
  const m = /^(buy|long|sell|short|\+|-)\s*(\d+(?:\.\d+)?\s*x?\s+)?(call|put|stock|share|shares)s?\s*(\d+(?:\.\d+)?)?\s*(?:@|at|for)\s*(\d+(?:\.\d+)?)$/i.exec(source.trim());
  if (!m) throw new Error(`"${source.trim()}": write each position like buy call 100 @ 3.2; sell 2 put 90 @ 1.5; buy stock @ 101`);
  const kind = /^s/i.test(m[3]) ? 'stock' : m[3].toLowerCase(), sign = /^(buy|long|\+)$/i.test(m[1]) ? 1 : -1;
  if (kind !== 'stock' && m[4] === undefined) throw new Error(`"${source.trim()}": the strike is missing`);
  return { n: sign * (m[2] ? parseFloat(m[2]) : 1), kind, strike: Number(m[4] ?? 0), price: Number(m[5]) };
}
function main() {
  const legs = (arg('legs') ?? '').split(/[;\n]+/).filter((s) => s.trim()).map(leg), size = number('size', 1);
  if (!legs.length || legs.length > 12) throw new Error('legs is needed, 1 to 12 positions separated by ;');
  if (!(size > 0)) throw new Error('size is the number of shares in a contract, above 0');
  const worth = (l, s) => (l.kind === 'stock' ? s : l.kind === 'call' ? Math.max(0, s - l.strike) : Math.max(0, l.strike - s));
  const pnl = (s) => legs.reduce((t, l) => t + l.n * (worth(l, s) - l.price), 0) * size, r = (x) => round(x, 10);
  const points = [...new Set([0, ...legs.filter((l) => l.kind !== 'stock').map((l) => l.strike)])].sort((a, b) => a - b), last = points.at(-1);
  const beyond = legs.reduce((t, l) => t + (l.kind === 'put' ? 0 : l.n), 0) * size; // the slope above the highest strike
  const values = points.map(pnl), even = [];
  const cross = (x) => { if (x >= 0 && !even.some((e) => Math.abs(e - x) < 1e-9 * Math.max(1, x))) even.push(x); };
  const tiny = (v) => Math.abs(v) < 1e-9 * size * Math.max(1, last);
  points.forEach((p, i) => { if (tiny(values[i])) cross(p); else if (i && !tiny(values[i - 1]) && values[i] * values[i - 1] < 0) cross(points[i - 1] + ((p - points[i - 1]) * values[i - 1]) / (values[i - 1] - values[i])); });
  if (beyond && !tiny(values.at(-1)) && values.at(-1) * beyond < 0) cross(last - values.at(-1) / beyond);
  const cost = legs.reduce((t, l) => t + l.n * l.price, 0) * size;
  const at = (arg('at') ?? '').split(/[\s,;]+/).filter(Boolean).map(Number); if (at.some((v) => !(v >= 0))) throw new Error('at is a list of prices, like 90,100,110');
  return { [cost >= 0 ? 'paid' : 'received']: r(Math.abs(cost)), max_profit: beyond > 0 ? 'unlimited' : r(Math.max(...values)), max_loss: beyond < 0 ? 'unlimited' : r(Math.max(0, -Math.min(...values))), break_even: even.sort((a, b) => a - b).map(r), at_expiry: [...new Set([...points, ...at])].sort((a, b) => a - b).map((p) => ({ price: p, profit: r(pnl(p)) })), note: size === 1 ? 'per share: give size 100 for contracts of 100' : `for contracts of ${size}` };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
