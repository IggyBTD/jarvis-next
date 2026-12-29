// What a series of prices did: return, volatility, Sharpe ratio, deepest fall, and a moving-average rule tested on it without looking ahead.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

function main() {
  const p = (arg('prices') ?? '').replace(/[[\]]/g, '').split(/[\s,;]+/).filter(Boolean).map(Number), year = number('per_year', 252), free = number('risk_free_percent', 0) / 100;
  if (p.length < 3 || p.some((v) => !(v > 0))) throw new Error('prices needs at least three numbers above 0, oldest first');
  if (!(year > 0)) throw new Error('per_year is how many prices a year has: 252 days, 52 weeks, 12 months');
  const measure = (moves) => {
    const n = moves.length, mean = moves.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(moves.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)), end = moves.reduce((a, b) => a * (1 + b), 1);
    let top = 1, now = 1, deep = 0, from = 0, at = [0, 0]; moves.forEach((m, i) => { now *= 1 + m; if (now > top) { top = now; from = i + 1; } if (now / top - 1 < deep) { deep = now / top - 1; at = [from, i + 1]; } });
    return { total_return_percent: round((end - 1) * 100, 10), yearly_return_percent: round((end ** (year / n) - 1) * 100, 10), yearly_volatility_percent: round(sd * Math.sqrt(year) * 100, 10), sharpe: sd ? round(((mean - free / year) / sd) * Math.sqrt(year), 10) : null, deepest_fall_percent: round(deep * 100, 10), ...(deep ? { fall_from_to: at.map((i) => i + 1) } : {}) };
  };
  const moves = p.slice(1).map((v, i) => v / p[i] - 1), out = { prices: p.length, ...measure(moves), up_share_percent: round((100 * moves.filter((m) => m > 0).length) / moves.length, 10), best_percent: round(Math.max(...moves) * 100, 10), worst_percent: round(Math.min(...moves) * 100, 10) };
  if (arg('averages')) {
    const [fast, slow] = arg('averages').split(/[\s,;/]+/).map(Number), cost = number('cost_percent', 0) / 100;
    if (!(Number.isInteger(fast) && Number.isInteger(slow) && fast >= 1 && slow > fast && slow < p.length)) throw new Error(`averages are two whole numbers, the shorter first, like 10,30, the longer under ${p.length}`);
    const mean = (i, n) => p.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n;
    let held = 0, trades = 0;
    // decided on the close of day i, so it earns the move from i to i + 1 and never one it already saw
    const got = moves.slice(slow - 1).map((m, k) => { const i = slow - 1 + k, want = mean(i, fast) > mean(i, slow) ? 1 : 0, paid = want !== held ? cost : 0; if (want !== held) trades += 1; held = want; return (1 + want * m) * (1 - paid) - 1; });
    if (got.length < 2) throw new Error('too few prices are left after the longer average');
    out.rule = { rule: `hold while the ${fast} average is above the ${slow} average`, trades, ...measure(got), just_holding_percent: round((p.at(-1) / p[slow - 1] - 1) * 100, 10), note: 'past prices only; a rule that fits them says little about the next ones' };
  }
  return out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
