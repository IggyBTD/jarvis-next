// Black-Scholes(-Merton) price and Greeks of a European option, or the implied volatility when a market price is given.
// Pure: no imports, no files, no network. A calculator for theory, not a quote and not advice.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const round = (x) => { const r = Number(x.toPrecision(8)); return r === 0 || Math.abs(r) < 1e-12 ? 0 : r; };
function num(name, { need = true, min = -Infinity, over = -Infinity, max = Infinity, fallback } = {}) {
  const t = arg(name)?.replace(/\s*%$/, '');
  if (t === undefined) { if (need) throw new Error(`${name} is needed`); return fallback; }
  const v = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(t) ? Number(t) : NaN;
  if (!Number.isFinite(v)) throw new Error(`${name} must be a number, got "${t.slice(0, 40)}"`);
  if (v < min || v <= over || v > max) throw new Error(`${name} must be ${over !== -Infinity ? `more than ${over}` : `at least ${min}`}${max !== Infinity ? ` and at most ${max}` : ''}`);
  return v;
}
const density = (x) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
function N(x) { // P(Z < x), right to about 13 digits
  if (x > 0) return 1 - N(-x);
  const a = -x;
  if (a < 3) { let term = a, sum = a; for (let k = 1; k < 200 && term > sum * 1e-17; k++) { term *= (a * a) / (2 * k + 1); sum += term; } return 0.5 - density(a) * sum; }
  let f = 0; for (let k = 200; k > 0; k--) f = k / (a + f);
  return density(a) / (a + f);
}

function price(type, S, K, T, r, q, vol) {
  const s = type === 'call' ? 1 : -1, dS = S * Math.exp(-q * T), dK = K * Math.exp(-r * T);
  if (T === 0 || vol === 0) return { price: Math.max(0, s * (dS - dK)) };
  const w = vol * Math.sqrt(T), d1 = Math.log(dS / dK) / w + w / 2, d2 = d1 - w;
  return {
    price: Math.max(0, s * (dS * N(s * d1) - dK * N(s * d2))), d1, d2,
    delta: s * Math.exp(-q * T) * N(s * d1), gamma: (Math.exp(-q * T) * density(d1)) / (S * w), vega: (dS * density(d1) * Math.sqrt(T)) / 100,
    theta: (-(dS * density(d1) * vol) / (2 * Math.sqrt(T)) - s * r * dK * N(s * d2) + s * q * dS * N(s * d1)) / 365, rho: (s * T * dK * N(s * d2)) / 100,
  };
}

function main() {
  const types = { call: ['call'], put: ['put'], both: ['call', 'put'] }[arg('type')?.toLowerCase() ?? 'both'];
  if (!types) throw new Error('type must be call, put or both');
  const S = num('spot', { over: 0 }), K = num('strike', { over: 0 });
  if ((arg('days') === undefined) === (arg('years') === undefined)) throw new Error('give the time to expiry as days or as years, one of them');
  const T = arg('days') !== undefined ? num('days', { min: 0, max: 36500 }) / 365 : num('years', { min: 0, max: 100 });
  const rate = num('rate_percent', { min: -50, max: 200 }), yieldP = num('yield_percent', { need: false, min: -50, max: 200, fallback: 0 });
  const market = num('market_price', { need: false, min: 0 });
  const base = { spot: S, strike: K, days: round(T * 365), rate: `${rate}%`, ...(yieldP ? { dividend_yield: `${yieldP}%` } : {}) };
  const r = rate / 100, q = yieldP / 100;
  if (market !== undefined) {
    if (arg('vol_percent') !== undefined) throw new Error('give vol_percent for a price or market_price for the implied volatility, not both');
    if (types.length > 1) throw new Error('an implied volatility needs type call or put');
    if (T === 0) throw new Error('at expiry a price says nothing about volatility');
    const [type] = types, low = price(type, S, K, T, r, q, 0).price, high = type === 'call' ? S * Math.exp(-q * T) : K * Math.exp(-r * T);
    if (market <= low || market >= high) throw new Error(`no volatility gives ${market}: a ${type} like this is worth more than ${round(low)} and less than ${round(high)}`);
    let a = 0, b = 1;
    while (price(type, S, K, T, r, q, b).price < market) { a = b; b *= 2; if (b > 1000) throw new Error('the implied volatility is beyond any sense'); }
    for (let i = 0; i < 200; i++) { const m = (a + b) / 2; if (m === a || m === b) break; if (price(type, S, K, T, r, q, m).price < market) a = m; else b = m; }
    return { ...base, type, market_price: market, implied_vol_percent: round(b * 100) };
  }
  const vol = num('vol_percent', { min: 0, max: 2000 });
  if (vol > 0 && vol < 1) throw new Error(`vol_percent is in percent: write 20 for 20%, so ${vol} should probably be ${round(vol * 100)}`);
  const out = { ...base, vol: `${vol}%` };
  for (const t of types) out[t] = Object.fromEntries(Object.entries(price(t, S, K, T, r, q, vol / 100)).map(([k, v]) => [k, round(v)]));
  out.note = T === 0 || vol === 0 ? 'without time or volatility only the value of exercising is left, so there are no Greeks' : 'European; vega per 1 point of volatility, theta per calendar day, rho per 1 point of rate';
  return out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
