// Supply and demand with straight lines (equilibrium, tax, subsidy, price limits, surplus) and elasticities, as IB Economics defines them.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

// "100 - 2P", "Q = 100 - 2P" or "P = 50 - 0.5Q" -> quantity as { a, b }: Q = a + b P
function curve(source, name) {
  const s = (source ?? '').replace(/−/g, '-').replace(/\s+/g, '').toUpperCase().replace(/^Q[DS]?=/, 'Q=');
  const [left, right] = s.includes('=') ? s.split('=') : ['Q', s];
  const of = left === 'Q' ? 'P' : left === 'P' ? 'Q' : null, terms = right?.match(/[+-]?[^+-]+/g);
  if (!of || !terms || terms.join('') !== right) throw new Error(`${name} must be a straight line like 100 - 2P or P = 50 - 0.5Q`);
  let k = 0, m = 0;
  for (const t of terms) { const x = /^([+-]?)(\d*\.?\d*)\*?([PQ]?)$/.exec(t); if (!x || (!x[2] && !x[3]) || (x[3] && x[3] !== of)) throw new Error(`${name}: cannot read "${t}"`); const v = (x[1] === '-' ? -1 : 1) * (x[2] ? Number(x[2]) : 1); if (x[3]) m += v; else k += v; }
  if (of === 'P') return { a: k, b: m };
  if (!m) throw new Error(`${name}: the price does not depend on the quantity, which this cannot do`);
  return { a: -k / m, b: 1 / m };
}
const r = (x) => round(x, 10);
function supplyDemand() {
  const D = curve(arg('demand'), 'demand'), S = curve(arg('supply'), 'supply');
  if (D.b > 0) throw new Error('demand must fall when the price rises'); if (S.b < 0) throw new Error('supply must rise with the price');
  if (D.b === S.b) throw new Error('the lines are parallel');
  const qd = (p) => Math.max(0, D.a + D.b * p), qs = (p) => Math.max(0, S.a + S.b * p);
  const top = D.b ? -D.a / D.b : null, floor = S.b ? Math.max(0, -S.a / S.b) : 0;
  // surplus: the triangle between the price and the line, cut at zero price and zero quantity
  const cs = (p) => (top === null ? null : p >= top ? 0 : ((top - p) * qd(p)) / 2), ps = (p) => (p <= floor ? 0 : ((p - floor) * (qs(p) + qs(floor))) / 2);
  const P = (D.a - S.a) / (S.b - D.b), Q = D.a + D.b * P;
  if (!(P >= 0 && Q > 0)) throw new Error('the lines do not cross at a positive price and quantity');
  const ped = (D.b * P) / Q, pes = (S.b * P) / Q;
  const out = { price: r(P), quantity: r(Q), revenue: r(P * Q), consumer_surplus: cs(P) === null ? 'unlimited' : r(cs(P)), producer_surplus: r(ps(P)), demand_elasticity: r(ped), supply_elasticity: r(pes) };
  const tax = number('tax'), subsidy = number('subsidy'), max = number('max_price'), min = number('min_price');
  if ([tax, subsidy, max, min].filter((v) => v !== undefined).length > 1) throw new Error('one of tax, subsidy, max_price, min_price at a time');
  if (tax !== undefined || subsidy !== undefined) {
    const t = tax ?? -subsidy; if (!(Math.abs(t) > 0) || (tax ?? subsidy) < 0) throw new Error('tax or subsidy is an amount per unit, above 0');
    const pc = (D.a - S.a + S.b * t) / (S.b - D.b), pp = pc - t, q = D.a + D.b * pc; // buyers pay pc, sellers keep pp
    if (!(q > 0) || pp < 0) throw new Error('with that nothing is sold any more');
    const dead = Math.abs(((Q - q) * t) / 2);
    Object.assign(out, tax !== undefined ? { with_tax: { buyers_pay: r(pc), sellers_keep: r(pp), quantity: r(q), tax_revenue: r(t * q), buyers_bear_percent: r((100 * (pc - P)) / t), welfare_loss: r(dead) } } : { with_subsidy: { buyers_pay: r(pc), sellers_get: r(pp), quantity: r(q), cost_to_government: r(-t * q), welfare_loss: r(dead) } });
  }
  if (max !== undefined) out.with_max_price = max >= P ? { note: 'above the equilibrium price: no effect' } : { price: max, demanded: r(qd(max)), supplied: r(qs(max)), shortage: r(qd(max) - qs(max)) };
  if (min !== undefined) out.with_min_price = min <= P ? { note: 'below the equilibrium price: no effect' } : { price: min, demanded: r(qd(min)), supplied: r(qs(min)), surplus: r(qs(min) - qd(min)) };
  return out;
}
function elasticity() {
  const [p1, p2, q1, q2] = ['p1', 'p2', 'q1', 'q2'].map((k) => number(k));
  if ([p1, p2, q1, q2].some((v) => v === undefined || v < 0) || !p1 || !q1 || p1 === p2) throw new Error('elasticity needs p1, p2 (price or income) and q1, q2 (quantity), above 0 and p1 not p2');
  const dq = (q2 - q1) / q1, dp = (p2 - p1) / p1, e = dq / dp, size = Math.abs(e);
  return { change_in_quantity_percent: r(dq * 100), change_in_price_percent: r(dp * 100), elasticity: r(e), midpoint_elasticity: r((q2 - q1) / (q2 + q1) / ((p2 - p1) / (p2 + p1))), as_price_elasticity: Math.abs(size - 1) < 1e-9 ? 'unit elastic' : size > 1 ? 'elastic' : size === 0 ? 'perfectly inelastic' : 'inelastic', revenue: [r(p1 * q1), r(p2 * q2)], note: 'as income elasticity: above 0 a normal good, below 0 an inferior one; as cross elasticity: above 0 substitutes, below 0 complements' };
}
function main() { return arg('demand') || arg('supply') ? supplyDemand() : elasticity(); }

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
