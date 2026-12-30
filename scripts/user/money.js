// Interest, saving, loans and investments: exact sums only, no advice. Pure: no imports, no files.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const cents = (x) => { if (!Number.isFinite(x)) throw new Error('the number is too large'); return Number(`${Math.round(Number(`${x}e2`))}e-2`) || 0; };
function bisect(f, lo, hi) { let a = f(lo); if (!(a * f(hi) <= 0)) return null; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2, v = f(m); if (v === 0) return m; if (v * a > 0) { lo = m; a = v; } else hi = m; } return (lo + hi) / 2; }
function grow() {
  const amount = number('amount', 0), rate = number('rate_percent'), years = number('years'), add = number('deposit', 0), target = number('target'), n = number('per_year', add ? 12 : 1);
  if (!(n >= 1 && n <= 366)) throw new Error('per_year is how often a year interest is added, 1 to 366');
  if (years !== undefined && !(years > 0 && years <= 200)) throw new Error('years must be between 0 and 200');
  const end = (r, y) => { const i = r / 100 / n, k = n * y; return amount * (1 + i) ** k + (i ? (add * ((1 + i) ** k - 1)) / i : add * k); }; // a deposit at the end of each period
  const base = { amount, ...(add ? { deposit_each_period: add } : {}), per_year: n };
  if (target !== undefined && years === undefined) { if (rate === undefined) throw new Error('give rate_percent or years'); if (amount >= target) return { ...base, rate_percent: rate, target, years_needed: 0, note: 'already reached' }; const y = bisect((x) => end(rate, x) - target, 0, 200); if (y === null) throw new Error('the target is not reached within 200 years'); return { ...base, rate_percent: rate, target, years_needed: round(y, 10) }; }
  if (target !== undefined && rate === undefined) { const r = bisect((x) => end(x, years) - target, -99, 1000); if (r === null) throw new Error('no rate reaches the target'); return { ...base, years, target, rate_needed_percent: round(r, 10) }; }
  if (rate === undefined || years === undefined) throw new Error('grow needs amount, rate_percent and years (or a target and one of the two)');
  const v = end(rate, years), paid = amount + add * n * years, inflation = number('inflation_percent');
  const out = { ...base, rate_percent: rate, years, end_value: cents(v), paid_in: cents(paid), interest: cents(v - paid), effective_rate_percent: round(((1 + rate / 100 / n) ** n - 1) * 100, 10) };
  if (inflation !== undefined) out.in_todays_money = cents(v / (1 + inflation / 100) ** years);
  if (target !== undefined) out.target_missing = cents(target - v);
  return out;
}
function loan() {
  const amount = number('amount'), rate = number('rate_percent'), years = number('years'), n = number('per_year', 12), pay = number('payment');
  if (!(amount > 0) || rate === undefined || rate < 0) throw new Error('loan needs amount, rate_percent and years (or payment)');
  if (!(n >= 1 && n <= 366)) throw new Error('per_year is how many payments a year, 1 to 366');
  const i = rate / 100 / n;
  if (pay !== undefined) { if (pay <= amount * i) throw new Error('that payment does not even cover the interest'); const k = i ? -Math.log(1 - (amount * i) / pay) / Math.log(1 + i) : amount / pay; return { payment: pay, payments_needed: Math.ceil(k - 1e-9), years: round(k / n, 10), interest: cents(pay * k - amount) }; }
  if (!(years > 0 && years <= 100)) throw new Error('years must be between 0 and 100');
  const k = n * years, p = i ? (amount * i) / (1 - (1 + i) ** -k) : amount / k;
  return { amount, rate_percent: rate, years, payment: cents(p), payments: round(k), total_paid: cents(p * k), interest: cents(p * k - amount) };
}
function invest() {
  const flows = (arg('flows') ?? '').split(/[\s;,]+/).filter(Boolean).map(Number), rate = number('rate_percent');
  if (flows.length < 2 || flows.length > 100 || flows.some((f) => !Number.isFinite(f))) throw new Error('flows are the money of year 0, 1, 2 ..., like -1000,300,400,500');
  const npv = (r) => flows.reduce((s, f, t) => s + f / (1 + r / 100) ** t, 0), turns = flows.filter((f) => f).map(Math.sign).filter((s, i, l) => i && s !== l[i - 1]).length;
  const irr = turns === 1 ? bisect(npv, -99, 10000) : null;
  let sum = 0, back = null;
  flows.forEach((f, t) => { if (back === null && t && sum < 0 && sum + f >= 0) back = t - 1 - sum / f; sum += f; });
  return { ...(rate !== undefined ? { rate_percent: rate, net_present_value: cents(npv(rate)) } : {}), irr_percent: irr === null ? null : round(irr, 10), ...(turns > 1 ? { note: 'the flows change sign more than once, so there is no single internal rate' } : {}), payback_years: back === null ? 'never' : round(back, 10), sum: cents(sum) };
}
function main() {
  const jobs = { grow, loan, invest }, what = arg('do') ?? (arg('flows') ? 'invest' : 'grow');
  if (!Object.hasOwn(jobs, what)) throw new Error('do is grow, loan or invest');
  return { do: what, ...jobs[what]() };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
