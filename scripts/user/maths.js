// Five listed scripts in one file, because all read formulas with the same parser: `calc` (expr) works out sums exactly, `solve`
// (equation) finds roots, extrema, a derivative, a sigma sum or an integral, `linear` (equations) solves systems, `matrix` (a) does matrices and
// vectors, `uncertainty` (measured) carries measurement errors through a formula. No imports, no files, no network, no eval: a formula can only become a number.
// Whole numbers and fractions stay exact (BigInt over BigInt) as long as no function forces a decimal, so 0.1 + 0.2 is 0.3.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const MAX_BITS = 40000;

// ---- exact numbers: { n, d }, d > 0, lowest terms; anything else is a plain JavaScript number ------------------------------------
const abs = (n) => (n < 0n ? -n : n);
const gcd = (a, b) => { a = abs(a); b = abs(b); while (b) [a, b] = [b, a % b]; return a; };
const bits = (n) => abs(n).toString(16).length * 4;
const rat = (n, d = 1n) => { if (d === 0n) throw new Error('division by zero'); if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d) || 1n; return { n: n / g, d: d / g }; };
const isRat = (v) => typeof v === 'object';
const isInt = (v) => isRat(v) && v.d === 1n;
const literal = (s) => { // "6.02e23" as an exact number
  const [, whole, dec = '', exp = '0'] = /^(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(s);
  const e = Number(exp) - dec.length;
  if (Math.abs(e) > 5000) throw new Error(`${s} is out of range`);
  const n = BigInt(whole + dec);
  return e >= 0 ? rat(n * 10n ** BigInt(e)) : rat(n, 10n ** BigInt(-e));
};
// the first `sig` digits, rounded once: { s, e } means s times ten to the e
function digits(v, sig) {
  const n = abs(v.n), d = v.d;
  if (n === 0n) return { s: '0', e: 0 };
  let k = sig - (String(n).length - String(d).length);
  for (;;) {
    const a = k >= 0 ? n * 10n ** BigInt(k) : n, b = k >= 0 ? d : d * 10n ** BigInt(-k);
    const s = String((2n * a + b) / (2n * b));
    if (s.length <= sig) return { s: (v.n < 0n ? '-' : '') + s, e: -k };
    k -= s.length - sig;
  }
}
const num = (v) => { if (!isRat(v)) return v; const { s, e } = digits(v, 20); return Number(`${s}e${e}`); };

function add(a, b, sign = 1n) { return isRat(a) && isRat(b) ? rat(a.n * b.d + sign * b.n * a.d, a.d * b.d) : num(a) + Number(sign) * num(b); }
function mul(a, b) { return isRat(a) && isRat(b) ? rat(a.n * b.n, a.d * b.d) : num(a) * num(b); }
function div(a, b) { if (num(b) === 0) throw new Error('division by zero'); return isRat(a) && isRat(b) ? rat(a.n * b.d, a.d * b.n) : num(a) / num(b); }
function pow(a, b) {
  if (num(a) === 0 && num(b) <= 0) throw new Error(num(b) === 0 ? '0^0 has no value' : 'division by zero');
  if (isRat(a) && isInt(b) && (bits(a.n) + bits(a.d)) * Math.abs(Number(b.n)) <= MAX_BITS) { const k = abs(b.n); return b.n < 0n ? rat(a.d ** k, a.n ** k) : rat(a.n ** k, a.d ** k); }
  const r = Math.pow(num(a), num(b));
  if (Number.isNaN(r)) throw new Error(num(a) >= 0 ? 'the number is too large' : 'a negative number to a fractional power has no real value (cbrt(x) is the real cube root)');
  return r;
}
const isqrt = (n) => { if (n < 2n) return n; let x = 1n << BigInt((bits(n) >> 1) + 1); for (;;) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; } };
const perfect = (v) => { if (v.n < 0n) return null; const a = isqrt(v.n), b = isqrt(v.d); return a * a === v.n && b * b === v.d ? rat(a, b) : null; };
const floorR = (v) => (v.n >= 0n ? v.n / v.d : -((-v.n + v.d - 1n) / v.d));
const whole = (name, v, min = 0n) => { if (!isInt(v) || v.n < min) throw new Error(`${name} needs whole numbers from ${min} up`); return v.n; };
const product = (from, to) => { let r = 1n; for (let i = from; i <= to; i++) { r *= i; if ((i & 63n) === 0n && bits(r) > MAX_BITS) throw new Error('the number is too large'); } return r; };
const choose = (n, k) => { if (k > n) return 0n; if (k > n - k) k = n - k; if (k > 5000n) throw new Error('the number is too large'); let r = 1n; for (let i = 1n; i <= k; i++) r = (r * (n - k + i)) / i; return r; };

// ---- functions -------------------------------------------------------------------------------------------------------------------
// sin(180 deg) is 0 and tan(90 deg) has no value, although pi itself is rounded
const snap = (r, x) => (Math.abs(x) > 1e-3 && Math.abs(r) < 4e-16 * Math.max(1, Math.abs(x)) ? 0 : r);
const sin = (x) => snap(Math.sin(x), x), cos = (x) => snap(Math.cos(x), x);
const F = { // name: [fewest arguments, most, on plain numbers]
  sin: [1, 1, sin], cos: [1, 1, cos], tan: [1, 1, (x) => (cos(x) === 0 ? NaN : sin(x) === 0 ? 0 : Math.tan(x))],
  sec: [1, 1, (x) => (cos(x) === 0 ? NaN : 1 / cos(x))], csc: [1, 1, (x) => (sin(x) === 0 ? NaN : 1 / sin(x))], cot: [1, 1, (x) => (sin(x) === 0 ? NaN : cos(x) / sin(x))],
  asin: [1, 1, Math.asin], acos: [1, 1, Math.acos], atan: [1, 1, Math.atan], atan2: [2, 2, Math.atan2], sinh: [1, 1, Math.sinh], cosh: [1, 1, Math.cosh], tanh: [1, 1, Math.tanh],
  exp: [1, 1, Math.exp], ln: [1, 1, Math.log], log10: [1, 1, Math.log10], log2: [1, 1, Math.log2], cbrt: [1, 1, Math.cbrt], hypot: [2, 9, Math.hypot],
  log: [1, 2, (x, b) => { if (b === undefined) throw new Error('write ln(x), log10(x) or log(x, base): log alone means different things'); return b === 10 ? Math.log10(x) : b === 2 ? Math.log2(x) : Math.log(x) / Math.log(b); }],
  sqrt: [1, 1, Math.sqrt], abs: [1, 1, Math.abs], sign: [1, 1, Math.sign], floor: [1, 1, Math.floor], ceil: [1, 1, Math.ceil],
  round: [1, 2, (x, k = 0) => { const r = Number(`${Math.round(Number(`${Math.abs(x)}e${k}`))}e${-k}`); return Math.sign(x) * (Number.isNaN(r) ? Math.abs(x) : r); }],
  min: [1, 99, Math.min], max: [1, 99, Math.max], mod: [2, 2, (a, b) => a - b * Math.floor(a / b)],
  factorial: [1, 1], nCr: [2, 2], nPr: [2, 2], gcd: [2, 99], lcm: [2, 99],
};
const E = { // the same on exact numbers, where that can stay exact
  sqrt: (a) => perfect(a), abs: (a) => rat(abs(a.n), a.d), sign: (a) => rat(a.n > 0n ? 1n : a.n < 0n ? -1n : 0n), floor: (a) => rat(floorR(a)), ceil: (a) => rat(-floorR(rat(-a.n, a.d))),
  round: (a, k = rat(0n)) => { if (!isInt(k) || abs(k.n) > 100n) throw new Error('round takes a number of decimals'); const p = k.n >= 0n ? rat(10n ** k.n) : rat(1n, 10n ** -k.n); const m = mul(a, p); const r = rat(floorR(add(rat(abs(m.n), m.d), rat(1n, 2n)))); return div(m.n < 0n ? rat(-r.n) : r, p); },
  min: (...v) => v.reduce((a, b) => (add(a, b, -1n).n <= 0n ? a : b)), max: (...v) => v.reduce((a, b) => (add(a, b, -1n).n >= 0n ? a : b)),
  mod: (a, b) => add(a, mul(b, rat(floorR(div(a, b)))), -1n),
  factorial: (a) => rat(product(1n, whole('factorial', a))), nCr: (n, k) => rat(choose(whole('nCr', n), whole('nCr', k))),
  nPr: (n, k) => { whole('nPr', n); whole('nPr', k); return k.n > n.n ? rat(0n) : rat(product(n.n - k.n + 1n, n.n)); },
  gcd: (...v) => rat(v.map((x) => whole('gcd', x)).reduce(gcd)), lcm: (...v) => rat(v.map((x) => whole('lcm', x, 1n)).reduce((a, b) => (a / gcd(a, b)) * b)),
};
function call(name, args) {
  if (args.every(isRat) && E[name]) { const r = E[name](...args); if (r) return r; }
  if (!F[name][2]) throw new Error(`${name} needs whole numbers`);
  const r = F[name][2](...args.map(num));
  if (Number.isNaN(r)) throw new Error(`${name}(${args.map((a) => Number(num(a).toPrecision(6))).join(', ')}) has no real value`);
  return r;
}
const MATH = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI, deg: Math.PI / 180 };
// CODATA 2022 (SI units); g is the standard value, so a question that says 9.81 or 10 has to say so itself: g=9.81; ...
const PHYS = {
  c: ['299792458', 'm/s'], h: ['6.62607015e-34', 'J s'], hbar: ['1.054571817646e-34', 'J s'], G: ['6.67430e-11', 'N m^2/kg^2'], g: ['9.80665', 'm/s^2'], qe: ['1.602176634e-19', 'C'], eV: ['1.602176634e-19', 'J'],
  me: ['9.1093837139e-31', 'kg'], mp: ['1.67262192595e-27', 'kg'], mn: ['1.67492750056e-27', 'kg'], u: ['1.66053906892e-27', 'kg'], kB: ['1.380649e-23', 'J/K'], NA: ['6.02214076e23', '1/mol'], R: ['8.31446261815324', 'J/(mol K)'],
  eps0: ['8.8541878188e-12', 'F/m'], mu0: ['1.25663706127e-6', 'N/A^2'], ke: ['8.9875517862e9', 'N m^2/C^2'], sigma: ['5.670374419184e-8', 'W/(m^2 K^4)'], wien: ['2.897771955185e-3', 'm K'], a0: ['5.29177210544e-11', 'm'], atm: ['101325', 'Pa'],
};
const has = (o, k) => Object.hasOwn(o, k);

// ---- the parser: text -> tree ----------------------------------------------------------------------------------------------------
function tokens(source) {
  const re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_π°][A-Za-z_0-9]*)|(\*\*|[-+*/^%!(),×·÷−√²³])|(\S))/y;
  const out = [], s = source.trimEnd();
  for (let i = 0; i < s.length;) {
    re.lastIndex = i;
    const m = re.exec(s);
    i = re.lastIndex;
    if (m[1] !== undefined) out.push({ t: 'num', v: m[1] });
    else if (m[2] !== undefined) out.push({ t: 'id', v: m[2] === 'π' ? 'pi' : m[2] === '°' ? 'deg' : m[2] });
    else if (m[3] === '²' || m[3] === '³') out.push({ t: 'op', v: '^' }, { t: 'num', v: m[3] === '²' ? '2' : '3' });
    else if (m[3] !== undefined) out.push({ t: 'op', v: { '×': '*', '·': '*', '÷': '/', '−': '-', '**': '^' }[m[3]] ?? m[3] });
    else throw new Error(m[4] === '=' ? 'there is an = in a sum: use the script solve for an equation' : `unexpected "${m[4]}"`);
  }
  return out;
}
function parse(source) {
  const toks = tokens(source);
  let p = 0;
  const is = (o) => toks[p]?.t === 'op' && toks[p].v === o;
  const need = (o) => { if (!is(o)) throw new Error(toks[p] ? `expected "${o}" before "${toks[p].v}"` : `missing "${o}" at the end`); p += 1; };
  function sum() {
    let l = term();
    while (is('+') || is('-')) {
      const o = toks[p++].v, r = term();
      if (r[0] === '%' && l[0] !== '%') throw new Error(`"${o} 10%" can mean two things: write 100*(1 ${o} 10%) for a change of 10 percent`);
      l = [o, l, r];
    }
    return l;
  }
  function term() {
    let l = unary(), divided = false;
    for (;;) {
      const t = toks[p];
      if (t?.t === 'id' && t.v === 'of' && l[0] === '%') { p += 1; l = ['*', l, unary()]; }
      else if (is('*') || is('/')) { p += 1; divided = t.v === '/'; l = [t.v, l, unary()]; }
      else if (t?.t === 'id' || is('(') || is('√')) { // 2x, 2(x+1), x sin(x), 30 deg
        if (divided) throw new Error('a/b c can mean two things: write a/(b*c) or (a/b)*c');
        l = ['*', l, unary()];
      } else return l;
    }
  }
  function unary() {
    if (is('-')) { p += 1; return ['neg', unary()]; }
    if (is('+')) { p += 1; return unary(); }
    const base = postfix();
    if (!is('^')) return base;
    p += 1;
    return ['^', base, unary()]; // right to left, and 2^-x works
  }
  function postfix() {
    let l = primary();
    for (;;) {
      if (is('!')) { p += 1; l = ['call', 'factorial', [l]]; }
      else if (is('%')) {
        p += 1;
        const t = toks[p];
        if (t && (t.t === 'num' || is('(') || (t.t === 'id' && t.v !== 'of'))) throw new Error('% means percent here: write mod(a, b) for a remainder');
        l = ['%', l];
      } else return l;
    }
  }
  function primary() {
    const t = toks[p++];
    if (!t) throw new Error('the formula ends too early');
    if (t.t === 'num') return ['num', literal(t.v)];
    if (t.t === 'op' && t.v === '√') return ['call', 'sqrt', [primary()]];
    if (t.t === 'op') { if (t.v !== '(') throw new Error(`unexpected "${t.v}"`); const x = sum(); need(')'); return x; }
    if (!has(F, t.v)) return ['id', t.v];
    if (!is('(')) throw new Error(`${t.v} needs brackets, like ${t.v}(x)`);
    p += 1;
    const args = [];
    if (!is(')')) { args.push(sum()); while (is(',')) { p += 1; args.push(sum()); } }
    need(')');
    const [lo, hi] = F[t.v];
    if (args.length < lo || args.length > hi) throw new Error(`${t.v} takes ${lo === hi ? lo : `${lo} to ${hi}`} argument${hi === 1 ? '' : 's'}`);
    return ['call', t.v, args];
  }
  if (!toks.length) throw new Error('the formula is empty');
  const tree = sum();
  if (p < toks.length) throw new Error(toks[p].v === ',' ? 'unexpected ",": write 1234.5, a point for decimals and nothing between thousands' : `unexpected "${toks[p].v}"`);
  return tree;
}

// ---- working a tree out ----------------------------------------------------------------------------------------------------------
// own: the names given in the text (r=3); used: collects the constants of nature that were filled in, so the answer can show them
function value(name, own, used) {
  if (has(own, name)) return own[name];
  if (has(MATH, name)) return MATH[name];
  if (has(PHYS, name)) { used[name] = PHYS[name].join(' '); return literal(PHYS[name][0]); }
  throw new Error(`"${name}" has no value: give it first, like ${name}=3; ... (case matters; built in: ${[...Object.keys(MATH), ...Object.keys(PHYS)].join(' ')})`);
}
const HUNDRED = rat(100n);
function work([op, a, b], own, used) {
  if (op === 'num') return a;
  if (op === 'id') return value(a, own, used);
  if (op === 'call') return call(a, b.map((x) => work(x, own, used)));
  const l = work(a, own, used);
  if (op === 'neg') return isRat(l) ? rat(-l.n, l.d) : -l;
  if (op === '%') return div(l, HUNDRED);
  const r = work(b, own, used);
  const v = op === '+' ? add(l, r) : op === '-' ? add(l, r, -1n) : op === '*' ? mul(l, r) : op === '/' ? div(l, r) : pow(l, r);
  if (isRat(v) ? bits(v.n) + bits(v.d) > 4 * MAX_BITS : !Number.isFinite(v)) throw new Error('the number is too large');
  return v;
}
// the same as a fast function of one variable, NaN where there is no value
function compile([op, a, b], x, own, used) {
  if (op === 'num') { const v = num(a); return () => v; }
  if (op === 'id') { if (a === x) return (t) => t; const v = num(value(a, own, used)); return () => v; }
  if (op === 'call') {
    const args = b.map((n) => compile(n, x, own, used)), f = F[a][2];
    if (f) { if (a === 'log' && args.length === 1) f(1); return args.length === 1 ? (t) => f(args[0](t)) : (t) => f(...args.map((g) => g(t))); }
    return (t) => { const v = args.map((g) => g(t)); return v.every((n) => Number.isSafeInteger(n) && n >= 0) ? num(E[a](...v.map((n) => rat(BigInt(n))))) : NaN; };
  }
  const l = compile(a, x, own, used);
  if (op === 'neg') return (t) => -l(t);
  if (op === '%') return (t) => l(t) / 100;
  const r = compile(b, x, own, used);
  return { '+': (t) => l(t) + r(t), '-': (t) => l(t) - r(t), '*': (t) => l(t) * r(t), '/': (t) => l(t) / r(t), '^': (t) => Math.pow(l(t), r(t)) }[op];
}

const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };
// what is printed: value (a whole number in full, anything else to 12 digits) and, where that is rounded, the exact fraction
function show(v) {
  if (!isRat(v)) { if (!Number.isFinite(v)) throw new Error('the number is too large'); return { value: round(v) }; }
  if (v.d === 1n && abs(v.n) <= BigInt(Number.MAX_SAFE_INTEGER)) return { value: Number(v.n) };
  if (v.d === 1n && String(v.n).length <= 80) return { value: String(v.n) }; // as text: a JSON number would lose its last digits
  const { s, e } = digits(v, 12);
  const rounded = Number(`${s}e${e}`);
  const out = { value: Number.isFinite(rounded) && (rounded !== 0 || v.n === 0n) ? rounded : `${s.replace(/^(-?\d)(\d*?)0*$/, (_, i, f) => (f ? `${i}.${f}` : i))}e${e + s.replace('-', '').length - 1}` };
  if (v.d === 1n) out.digits = String(abs(v.n)).length;
  else if (v.d <= 1000000n) { const back = e < 0 ? rat(BigInt(s), 10n ** BigInt(-e)) : rat(BigInt(s) * 10n ** BigInt(e)), text = `${v.n}/${v.d}`; if ((back.n !== v.n || back.d !== v.d) && text.length <= 40) out.exact = text; }
  return out;
}

const NAME = /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*=(?!=)([\s\S]*)$/;
const parts = (text) => text.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
function assign(part, own, used) {
  const [, name, rest] = NAME.exec(part);
  if (has(F, name)) throw new Error(`${name} is a function, choose another name`);
  own[name] = work(parse(rest), own, used);
  return own[name];
}

function calc(text) {
  const list = parts(text), own = Object.create(null), used = {}, results = [];
  if (list.length > 20) throw new Error('at most 20 sums at a time');
  const onlyNames = list.every((s) => NAME.test(s));
  for (const s of list) {
    try {
      if (NAME.test(s)) { const v = assign(s, own, used); if (onlyNames) results.push({ expr: s, ...show(v) }); } else results.push({ expr: s, ...show(work(parse(s), own, used)) });
    } catch (e) { throw new Error(list.length > 1 ? `${s}: ${e.message}` : e.message); }
  }
  return { ...(results.length === 1 ? results[0] : { results }), ...(Object.keys(used).length ? { constants: used } : {}) };
}

// ---- solve -----------------------------------------------------------------------------------------------------------------------
const names = ([op, a, b], out = new Set()) => { if (op === 'id') out.add(a); else if (op === 'call') b.forEach((x) => names(x, out)); else if (op !== 'num') { names(a, out); if (b) names(b, out); } return out; };
// the coefficients of a polynomial with exact coefficients (lowest first), or null for anything else
function poly([op, a, b], x, own, used) {
  if (op === 'num') return [a];
  if (op === 'id') { if (a === x) return [rat(0n), rat(1n)]; const v = value(a, own, used); return isRat(v) ? [v] : null; }
  if (op === 'call') { if (names([op, a, b]).has(x)) return null; const v = work([op, a, b], own, used); return isRat(v) ? [v] : null; }
  const l = poly(a, x, own, used);
  if (!l) return null;
  if (op === 'neg') return l.map((c) => rat(-c.n, c.d));
  if (op === '%') return l.map((c) => div(c, HUNDRED));
  const r = poly(b, x, own, used);
  if (!r) return null;
  const times = (p, q) => { const o = Array.from({ length: p.length + q.length - 1 }, () => rat(0n)); p.forEach((c, i) => q.forEach((d, j) => { o[i + j] = add(o[i + j], mul(c, d)); })); return o; };
  if (op === '+' || op === '-') return Array.from({ length: Math.max(l.length, r.length) }, (_, i) => add(l[i] ?? rat(0n), r[i] ?? rat(0n), op === '+' ? 1n : -1n));
  if (op === '*') return l.length + r.length > 14 ? null : times(l, r);
  if (r.length > 1) return null;
  if (op === '/') return l.map((c) => div(c, r[0]));
  if (!isInt(r[0]) || r[0].n < 0n || r[0].n > 12n || (l.length - 1) * Number(r[0].n) > 12) return null;
  let o = [rat(1n)];
  for (let i = 0n; i < r[0].n; i++) o = times(o, l);
  return o;
}
const at = (p, x) => p.reduceRight((s, c) => s * x + c, 0);
function bisect(f, a, b) {
  let fa = f(a);
  for (let i = 0; i < 200; i++) { const m = (a + b) / 2; if (m === a || m === b) break; const fm = f(m); if (fm === 0) return m; if (Math.sign(fm) === Math.sign(fa)) { a = m; fa = fm; } else b = m; }
  return Math.abs(f(a)) <= Math.abs(f(b)) ? a : b;
}
// every real root of a polynomial: between two neighbouring turning points there is at most one
function realRoots(p) {
  if (p.length === 2) return [-p[0] / p[1]];
  const turns = realRoots(p.slice(1).map((c, i) => c * (i + 1)));
  const bound = 1 + Math.max(...p.slice(0, -1).map((c) => Math.abs(c / p.at(-1))));
  const f = (x) => at(p, x), small = (x) => Math.abs(f(x)) <= 1e-13 * p.reduce((s, c, i) => s + Math.abs(c) * Math.abs(x) ** i, 0);
  const roots = turns.filter(small), edges = [-bound, ...turns, bound];
  for (let i = 1; i < edges.length; i++) { const [a, b] = [edges[i - 1], edges[i]]; if (!small(a) && !small(b) && Math.sign(f(a)) !== Math.sign(f(b))) roots.push(bisect(f, a, b)); }
  return roots.sort((a, b) => a - b);
}
function solvePoly(p) {
  while (p.length && p.at(-1).n === 0n) p.pop();
  if (!p.length) return { roots: [], note: 'true for every value' };
  if (p.length === 1) return { roots: [], note: 'no solution' };
  if (p.length === 2) return { roots: [show(div(rat(-p[0].n, p[0].d), p[1]))] };
  const f = p.map(num);
  if (p.length === 3) {
    const [c, b, a] = p, disc = add(mul(b, b), mul(rat(4n), mul(a, c)), -1n), two = mul(rat(2n), a), root = perfect(disc);
    if (disc.n < 0n) { const re = num(div(rat(-b.n, b.d), two)), im = Math.abs(Math.sqrt(-num(disc)) / num(two)); return { roots: [], complex: [`${round(re)} + ${round(im)}i`, `${round(re)} - ${round(im)}i`], note: 'no real roots' }; }
    if (root) { const r = [add(rat(-b.n, b.d), root, -1n), add(rat(-b.n, b.d), root)].map((v) => div(v, two)).sort((x, y) => num(x) - num(y)); return { roots: (disc.n === 0n ? [r[0]] : r).map(show), ...(disc.n === 0n ? { note: 'a double root' } : {}) }; }
    const q = -(f[1] + (f[1] < 0 ? -1 : 1) * Math.sqrt(num(disc))) / 2;
    return { roots: [q / f[2], f[0] / q].sort((x, y) => x - y).map(show) };
  }
  // a root that is a simple fraction is found by trying it exactly
  const exact = (x) => { for (let d = 1n; d <= 200n; d++) { const n = Math.round(x * Number(d)); if (!Number.isSafeInteger(n)) break; const v = rat(BigInt(n), d); if (Math.abs(num(v) - x) < 1e-6 * Math.max(1, Math.abs(x)) && p.reduceRight((s, c) => add(mul(s, v), c), rat(0n)).n === 0n) return v; } return x; };
  const roots = [];
  for (const r of realRoots(f).map((x) => show(exact(x)))) if (!roots.some((q) => q.value === r.value)) roots.push(r);
  return { roots, note: roots.length ? 'all real roots' : 'no real roots' };
}
function scan(f, xs) {
  const roots = [], ys = xs.map(f), scale = Math.max(...ys.filter(Number.isFinite).map(Math.abs).sort((a, b) => a - b).slice(0, Math.ceil(ys.length / 2)), 1e-300);
  const push = (x) => { const r = [6, 9, 12].map((k) => round(x, k)).find((v) => f(v) === 0 || Math.abs(f(v)) < Math.abs(f(x))) ?? x; if (!roots.some((q) => Math.abs(q - r) <= 1e-9 * Math.max(1, Math.abs(r)))) roots.push(r); };
  for (let i = 0; i < xs.length; i++) {
    if (ys[i] === 0) { push(xs[i]); continue; }
    if (i && Number.isFinite(ys[i]) && Number.isFinite(ys[i - 1]) && ys[i] * ys[i - 1] < 0) { const x = bisect(f, xs[i - 1], xs[i]); if (Math.abs(f(x)) <= 1e-6 * Math.max(Math.abs(ys[i]), Math.abs(ys[i - 1]))) push(x); } // a pole changes sign too, but there f grows
    if (i > 1 && ys[i - 1] !== 0 && ys[i] * ys[i - 1] > 0 && ys[i - 1] * ys[i - 2] > 0 && Math.abs(ys[i - 1]) <= Math.abs(ys[i]) && Math.abs(ys[i - 1]) <= Math.abs(ys[i - 2])) { // touches zero without crossing
      const x = peak((t) => -Math.abs(f(t)), xs[i - 2], xs[i]);
      if (Math.abs(f(x)) <= 1e-13 * Math.max(1, scale)) push(x);
    }
  }
  return roots.sort((a, b) => a - b);
}
function peak(f, a, b) { // golden section: the top of f between a and b
  const k = (Math.sqrt(5) - 1) / 2;
  let c = b - k * (b - a), d = a + k * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < 90; i++) { if (fc >= fd) { b = d; d = c; fd = fc; c = b - k * (b - a); fc = f(c); } else { a = c; c = d; fc = fd; d = a + k * (b - a); fd = f(d); } }
  return (a + b) / 2;
}
const line = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => (i === n ? b : a + ((b - a) * i) / n));

const XK = [0.991455371120812639206854697526329, 0.949107912342758524526189684047851, 0.864864423359769072789712788640926, 0.741531185599394439863864773280788, 0.586087235467691130294144691658779, 0.405845151377397166906606412076961, 0.207784955007898467600689403773245, 0];
const WK = [0.022935322010529224963732008058970, 0.063092092629978553290700663189204, 0.104790010322250183839876322541518, 0.140653259715525918745189590510238, 0.169004726639267902826583426598550, 0.190350578064785409913256402421014, 0.204432940075298892414161999234649, 0.209482141084727828012999174891714];
const WG = [0, 0.129484966168869693270611432679082, 0, 0.279705391489276667901467771423780, 0, 0.381830050505118944950369775488975, 0, 0.417959183673469387755102040816327];
function integral(g, a, b) { // Gauss-Kronrod 7/15, the worst piece halved until the estimated error is small
  const piece = (lo, hi) => {
    const m = (lo + hi) / 2, w = (hi - lo) / 2; let k = 0, gs = 0;
    XK.forEach((x, i) => { for (const s of x ? [-1, 1] : [1]) { const y = g(m + s * w * x); if (!Number.isFinite(y)) throw new Error('the function has no value somewhere between the limits'); k += WK[i] * y; gs += WG[i] * y; } });
    return { lo, hi, v: k * w, err: Math.abs(k - gs) * w };
  };
  const list = line(a, b, 8).slice(1).map((hi, i) => piece(a + ((b - a) * i) / 8, hi));
  for (let i = 0; i < 1500; i++) {
    const total = list.reduce((s, p) => s + p.v, 0), err = list.reduce((s, p) => s + p.err, 0);
    if (err <= Math.max(1e-11, 1e-11 * Math.abs(total))) return total;
    const worst = list.reduce((m, p, j) => (p.err > list[m].err ? j : m), 0), { lo, hi } = list[worst], m = (lo + hi) / 2;
    if (m === lo || m === hi) break;
    list.splice(worst, 1, piece(lo, m), piece(m, hi));
  }
  const err = list.reduce((s, p) => s + p.err, 0), total = list.reduce((s, p) => s + p.v, 0);
  if (err <= 1e-7 * Math.max(1, Math.abs(total))) return total;
  throw new Error('the integral does not settle on a value: it may be infinite, or the function jumps between the limits');
}
function slope(f, x) { // Ridders: central differences pushed to a zero step
  let h = 0.05 * Math.max(1, Math.abs(x)) * (Math.abs(x) > 0 && Math.abs(x) < 0.05 ? Math.abs(x) * 5 : 1), best = NaN, err = Infinity, last = [];
  if (!Number.isFinite(f(x))) throw new Error('the function has no value there');
  for (let i = 0; i < 14; i++) {
    const row = [(f(x + h) - f(x - h)) / (2 * h)];
    for (let j = 1, k = 1.96; j <= i && Number.isFinite(last[j - 1]); j++, k *= 1.96) { row.push((row[j - 1] * k - last[j - 1]) / (k - 1)); const e = Math.max(Math.abs(row[j] - row[j - 1]), Math.abs(row[j] - last[j - 1])); if (e < err) { err = e; best = row[j]; } }
    last = row; h /= 1.4;
  }
  const s = 1e-6 * Math.max(1, Math.abs(x)), right = (f(x + s) - f(x)) / s, left = (f(x) - f(x - s)) / s;
  if (!(err <= 1e-6 * Math.max(1, Math.abs(best))) || !(Math.abs(right - left) <= 1e-3 * Math.max(1, Math.abs(best), Math.abs(right)))) throw new Error('the function has no slope there (a corner, a jump or the edge of where it has a value)');
  return best;
}

function solve(text) {
  const own = Object.create(null), used = {}, list = parts(text), last = list.pop();
  list.forEach((s) => { if (!NAME.test(s)) throw new Error(`"${s}": before the equation only values, like a=3`); assign(s, own, used); });
  const sides = last.split('=');
  if (sides.length > 2) throw new Error('more than one =');
  const find = arg('find') ?? 'roots';
  if (sides.length === 2 && find !== 'roots') { if (!/^\s*(?:y|[a-zA-Z]\s*\(\s*[a-zA-Z]\s*\))\s*$/.test(sides[0])) throw new Error(`${find} needs one formula, not an equation`); sides.shift(); }
  const tree = sides.length === 2 ? ['-', parse(sides[0]), parse(sides[1])] : parse(sides[0]);
  const free = [...names(tree)].filter((n) => !has(own, n) && !has(MATH, n));
  let x = arg('variable') ?? (free.includes('x') ? 'x' : free.length === 1 ? free[0] : null);
  if (!x) { const odd = free.filter((n) => !has(PHYS, n)); if (odd.length === 1) x = odd[0]; else throw new Error(free.length ? `say which is the unknown with variable (${free.join(', ')}) and give the others a value first, like a=3; ...` : 'there is no unknown in it: use the script calc'); }
  if (!/^[A-Za-z_]\w*$/.test(x) || has(F, x)) throw new Error('variable must be a name, like x');
  delete own[x];
  const f = compile(tree, x, own, used);
  const limit = (k) => { const t = arg(k); if (t === undefined) return undefined; const m = /^([+-]?)(?:inf|infinity|∞)$/i.exec(t); return m ? (m[1] === '-' ? -Infinity : Infinity) : num(work(parse(t), own, used)); };
  const from = limit('from'), to = limit('to');
  if ((from === undefined) !== (to === undefined)) throw new Error('give both from and to, or neither');
  if (!['integral', 'sum'].includes(find) && from !== undefined && !(from < to && Number.isFinite(from) && Number.isFinite(to))) throw new Error('from must be smaller than to, both finite');
  const base = { variable: x, find }, constants = () => (Object.keys(used).length ? { constants: used } : {});

  if (find === 'sum') { // sigma: x runs over the whole numbers from .. to
    if (from === undefined || !Number.isInteger(from) || !Number.isInteger(to) || to - from > 5000) throw new Error('sum needs whole numbers from and to, at most 5000 apart');
    let total = rat(0n);
    for (let k = from; k <= to; k++) { total = add(total, work(tree, { ...own, [x]: rat(BigInt(k)) }, used)); if (isRat(total) && bits(total.d) > 4000) total = num(total); }
    return { ...base, from, to, ...show(total), ...constants() };
  }
  if (find === 'derivative' && arg('at') === undefined) return { ...base, formula: derivative(tree, x, own, used), ...constants() };
  if (find === 'derivative') { const p = limit('at'); if (p === undefined || !Number.isFinite(p)) throw new Error('derivative needs at'); return { ...base, at: round(p), slope: round(slope(f, p), 9), value: round(f(p)), ...constants() }; }
  if (find === 'integral') {
    if (from === undefined) throw new Error('integral needs from and to');
    if (from === to) return { ...base, value: 0 };
    const [a, b, sign] = from < to ? [from, to, 1] : [to, from, -1];
    const v = Number.isFinite(a) && Number.isFinite(b) ? integral(f, a, b)
      : integral((t) => { const y = Number.isFinite(a) ? f(a + t / (1 - t)) / (1 - t) ** 2 : Number.isFinite(b) ? f(b - t / (1 - t)) / (1 - t) ** 2 : (f(t / (1 - t * t)) * (1 + t * t)) / (1 - t * t) ** 2; return y; }, Number.isFinite(a) || Number.isFinite(b) ? 0 : -1, 1);
    const clean = Math.abs(v) < 1e-11 ? 0 : v;
    return { ...base, from: String(arg('from')), to: String(arg('to')), value: round(sign * clean, 10), ...constants() };
  }
  if (find === 'extrema') {
    if (from === undefined) throw new Error('extrema needs from and to');
    const xs = line(from, to, 4000), ys = xs.map(f), found = [], w = (to - from) * 1e-8;
    for (let i = 1; i < 4000; i++) for (const s of [1, -1]) if (s * ys[i] > s * ys[i - 1] && s * ys[i] >= s * ys[i + 1]) {
      const raw = peak((t) => s * f(t), xs[i - 1], xs[i + 1]), y = f(raw);
      // a jump or a pole is no turning point: there the top lies below its neighbours or the curve moves a lot in no distance; a flat step has none either
      if (s * y < s * ys[i] - 1e-12 * Math.abs(y) || (y === ys[i] && ys[i] === ys[i + 1]) || !(Math.abs(f(raw + w) - y) + Math.abs(f(raw - w) - y) <= 1e-3 * (1 + Math.abs(y)))) continue;
      const p = [round(raw, 4), round(raw, 6)].find((v) => Math.abs(v - raw) <= 10 * w && s * f(v) >= s * y - 1e-12 * Math.abs(y)) ?? raw;
      found.push({ kind: s > 0 ? 'maximum' : 'minimum', at: round(p, 8), value: round(f(p), 10) });
    }
    const ends = [from, to].filter((t) => Number.isFinite(f(t))).map((t) => ({ at: round(t), value: round(f(t), 10) }));
    return { ...base, turning_points: found.slice(0, 20), ...(found.length > 20 ? { note: `the first 20 of ${found.length}, give a smaller range` } : {}), ends, ...constants() };
  }

  let p = null;
  try { p = poly(tree, x, own, used); } catch { /* not a polynomial with exact numbers: search for the roots instead */ }
  let r;
  if (p) {
    r = solvePoly(p);
    if (from !== undefined) { const all = r.roots.length; r.roots = r.roots.filter((q) => q.value >= from && q.value <= to); if (r.roots.length < all) r.note = `${all - r.roots.length} more outside from and to`; }
  } else {
    let range = [from ?? -100, to ?? 100], roots = scan(f, line(...range, 20000));
    if (!roots.length && from === undefined) { const far = Array.from({ length: 4001 }, (_, i) => 100 * 10 ** (i / 400)); range = [-1e12, 1e12]; roots = scan(f, [...far.map((v) => -v).reverse(), ...far]); }
    r = { roots: roots.slice(0, 20).map(show), searched: range.map((v) => round(v)), note: roots.length > 20 ? `the first 20 of ${roots.length}, give a smaller range` : 'found by searching that range' };
  }
  const { roots, ...rest } = r;
  return { ...base, roots: roots.map((q) => (q.exact ? q : q.value)), ...rest, ...constants() };
}

// ---- the derivative as a formula -------------------------------------------------------------------------------------------------
const N = (n) => ['num', rat(BigInt(n))];
const isN = (t, n) => t[0] === 'num' && t[1].d === 1n && t[1].n === BigInt(n);
const S = { // tidy as it is built: numbers together in front, nothing times 1 or 0, no + 0
  add: (a, b) => (isN(a, 0) ? b : isN(b, 0) ? a : a[0] === 'num' && b[0] === 'num' ? ['num', add(a[1], b[1])] : b[0] === '*' && b[1][0] === 'num' && b[1][1].n < 0n ? ['-', a, S.mul(['num', rat(-b[1][1].n, b[1][1].d)], b[2])] : text(a) === text(b) ? S.mul(N(2), a) : ['+', a, b]),
  mul: (a, b) => {
    if (isN(a, 0) || isN(b, 0)) return N(0);
    if (isN(a, 1)) return b;
    if (isN(b, 1)) return a;
    if (a[0] === 'num' && b[0] === 'num') return ['num', mul(a[1], b[1])];
    if (b[0] === 'num') return S.mul(b, a);
    if (b[0] === '*' && b[1][0] === 'num') return S.mul(S.mul(b[1], a), b[2]);
    if (b[0] === '/') return S.div(S.mul(a, b[1]), b[2]);
    if (a[0] === '/') return S.div(S.mul(a[1], b), a[2]);
    if (a[0] === '*' && a[1][0] === 'num') return ['*', a[1], S.mul(a[2], b)];
    if (text(a) === text(b)) return S.pow(a, N(2));
    return ['*', a, b];
  },
  div: (a, b) => (isN(a, 0) ? N(0) : isN(b, 1) ? a : text(a) === text(b) ? N(1) : a[0] === '*' && text(a[2]) === text(b) ? a[1] : a[0] === 'num' && b[0] === 'num' ? ['num', div(a[1], b[1])] : ['/', a, b]),
  pow: (a, b) => (isN(b, 0) ? N(1) : isN(b, 1) ? a : ['^', a, b]),
  neg: (a) => S.mul(N(-1), a),
};
const fn = (f, ...a) => ['call', f, a];
const OUTER = { // the derivative of f(u) without the inner one
  sin: (u) => fn('cos', u), cos: (u) => S.neg(fn('sin', u)), tan: (u) => S.pow(fn('sec', u), N(2)), sec: (u) => S.mul(fn('sec', u), fn('tan', u)), csc: (u) => S.neg(S.mul(fn('csc', u), fn('cot', u))), cot: (u) => S.neg(S.pow(fn('csc', u), N(2))),
  exp: (u) => fn('exp', u), ln: (u) => S.div(N(1), u), log10: (u) => S.div(N(1), S.mul(u, fn('ln', N(10)))), log2: (u) => S.div(N(1), S.mul(u, fn('ln', N(2)))),
  sqrt: (u) => S.div(N(1), S.mul(N(2), fn('sqrt', u))), cbrt: (u) => S.div(N(1), S.mul(N(3), S.pow(fn('cbrt', u), N(2)))),
  asin: (u) => S.div(N(1), fn('sqrt', ['-', N(1), S.pow(u, N(2))])), acos: (u) => S.div(N(-1), fn('sqrt', ['-', N(1), S.pow(u, N(2))])), atan: (u) => S.div(N(1), ['+', N(1), S.pow(u, N(2))]),
  sinh: (u) => fn('cosh', u), cosh: (u) => fn('sinh', u), tanh: (u) => ['-', N(1), S.pow(fn('tanh', u), N(2))],
};
function diff(t, x) {
  const [op, a, b] = t;
  if (!names(t).has(x)) return N(0);
  if (op === 'id') return N(1);
  if (op === 'neg') return S.neg(diff(a, x));
  if (op === '%') return S.div(diff(a, x), N(100));
  if (op === '+') return S.add(diff(a, x), diff(b, x));
  if (op === '-') return S.add(diff(a, x), S.neg(diff(b, x)));
  if (op === '*') return S.add(S.mul(diff(a, x), b), S.mul(a, diff(b, x)));
  if (op === '/') { if (!names(b).has(x)) return S.div(diff(a, x), b); if (!names(a).has(x)) return S.div(S.neg(S.mul(a, diff(b, x))), S.pow(b, N(2))); return S.div(S.add(S.mul(diff(a, x), b), S.neg(S.mul(a, diff(b, x)))), S.pow(b, N(2))); }
  if (op === '^') {
    if (!names(b).has(x)) return S.mul(S.mul(b, S.pow(a, b[0] === 'num' ? ['num', add(b[1], rat(-1n))] : ['-', b, N(1)])), diff(a, x));
    if (!names(a).has(x)) return S.mul(S.mul(t, a[0] === 'id' && a[1] === 'e' ? N(1) : fn('ln', a)), diff(b, x));
    return S.mul(t, S.add(S.mul(diff(b, x), fn('ln', a)), S.div(S.mul(b, diff(a, x)), a)));
  }
  if (a === 'log' && b.length === 2 && !names(b[1]).has(x)) return S.div(diff(b[0], x), S.mul(b[0], fn('ln', b[1])));
  if (!OUTER[a] || b.length !== 1) throw new Error(`no formula for the derivative of ${a}: give at for the slope at a point`);
  return S.mul(OUTER[a](b[0]), diff(b[0], x));
}
const RANK = { '+': 1, '-': 1, neg: 2, '*': 3, '/': 3, '^': 5 };
const rank = (t) => (t[0] === 'num' ? (t[1].n < 0n ? 2 : t[1].d === 1n ? 9 : 3) : RANK[t[0]] ?? 9);
const text = (t) => { // written so that the same parser reads it back
  const [op, a, b] = t, wrap = (u, min) => (rank(u) < min ? `(${text(u)})` : text(u));
  if (op === 'num') return a.d === 1n ? String(a.n) : `${a.n}/${a.d}`;
  if (op === 'id') return a;
  if (op === 'call') return `${a}(${b.map(text).join(', ')})`;
  if (op === 'neg') return `-${wrap(a, 3)}`;
  if (op === '%') return `${wrap(a, 9)}%`;
  if (op === '^') return `${wrap(a, 6)}^${wrap(b, 6)}`;
  if (op === '*') return isN(a, -1) ? `-${wrap(b, 4)}` : `${wrap(a, a[0] === 'num' && a[1].d === 1n ? 2 : a[0] === '*' ? 3 : 4)}*${wrap(b, b[0] === '*' ? 3 : 4)}`;
  return op === '/' ? `${wrap(a, a[0] === '*' ? 3 : 4)}/${wrap(b, 4)}` : `${text(a)} ${op} ${wrap(b, 3)}`;
};
function derivative(tree, x, own, used) {
  const t = text(diff(tree, x));
  // proof: the formula, read back, agrees with the slope found by numbers wherever both have a value
  const f = compile(tree, x, own, used), g = compile(parse(t), x, own, used);
  let agree = 0;
  for (const p of [0.37, 0.71, 1.3, 2.1, 3.7, -0.43, -1.6, 7.9]) { let s; try { s = slope(f, p); } catch { continue; } const v = g(p); if (!Number.isFinite(v)) continue; if (Math.abs(v - s) > 1e-5 * Math.max(1, Math.abs(s))) throw new Error('the formula could not be proved: give at for the slope at a point'); agree += 1; }
  if (!agree) throw new Error('the formula could not be checked at any point: give at for the slope at a point');
  return t;
}

// ---- systems of linear equations -------------------------------------------------------------------------------------------------
const plainR = (v) => (v.d === 1n ? String(v.n) : `${v.n}/${v.d}`);
function linearForm(tree, vars, own, used) { // -> { name: coefficient, '': constant }, exact
  const [op, a, b] = tree, zero = rat(0n);
  const free = [...names(tree)].filter((n) => vars.has(n));
  if (!free.length) { const v = work(tree, own, used); if (!isRat(v)) throw new Error('only whole numbers, decimals and fractions can stand in a system'); return { '': v }; }
  if (op === 'id') return { [a]: rat(1n) };
  const sum = (l, r, s) => Object.fromEntries([...new Set([...Object.keys(l), ...Object.keys(r)])].map((k) => [k, add(l[k] ?? zero, r[k] ?? zero, s)]));
  const times = (l, k) => Object.fromEntries(Object.entries(l).map(([n, v]) => [n, mul(v, k)]));
  if (op === 'neg') return times(linearForm(a, vars, own, used), rat(-1n));
  if (op === '+' || op === '-') return sum(linearForm(a, vars, own, used), linearForm(b, vars, own, used), op === '+' ? 1n : -1n);
  if (op === '*' || op === '/') {
    const l = linearForm(a, vars, own, used), r = linearForm(b, vars, own, used);
    if (Object.keys(r).every((k) => k === '')) return times(l, op === '*' ? r[''] : div(rat(1n), r['']));
    if (op === '*' && Object.keys(l).every((k) => k === '')) return times(r, l['']);
  }
  throw new Error('not linear: an unknown is multiplied by another, squared or inside a function (use solve for one equation with one unknown)');
}
function reduce(m, cols) { // reduced row echelon form, exact; -> the pivot columns
  const pivots = [];
  let row = 0;
  for (let c = 0; c < cols && row < m.length; c++) {
    const p = m.findIndex((r, i) => i >= row && r[c].n !== 0n);
    if (p < 0) continue;
    [m[row], m[p]] = [m[p], m[row]];
    const k = m[row][c];
    m[row] = m[row].map((v) => div(v, k));
    m.forEach((r, i) => { if (i !== row && r[c].n !== 0n) { const f = r[c]; m[i] = r.map((v, j) => add(v, mul(f, m[row][j]), -1n)); } });
    pivots.push(c); row += 1;
  }
  return pivots;
}
function linear(source) {
  const own = Object.create(null), used = {}, list = parts(source.replace(/\band\b/g, ';')), eqs = [];
  for (const s of list) {
    const sides = s.split('=');
    if (sides.length !== 2) throw new Error(`"${s}": each part needs one =, like 2x + 3y = 5; x - y = 1`);
    eqs.push(['-', parse(sides[0]), parse(sides[1])]);
  }
  if (eqs.length > 8) throw new Error('at most 8 equations');
  const vars = [...new Set(eqs.flatMap((e) => [...names(e)]))].sort();
  const joined = vars.find((v) => v.length > 1 && !/\d/.test(v) && [...v].every((c) => vars.includes(c)));
  if (joined) throw new Error(`"${joined}": write a * between two unknowns, or a space if it is one name`);
  if (!vars.length || vars.length > 8) throw new Error('between 1 and 8 unknowns');
  const forms = eqs.map((e) => linearForm(e, new Set(vars), own, used)), zero = rat(0n);
  const m = forms.map((f) => [...vars.map((v) => f[v] ?? zero), mul(f[''] ?? zero, rat(-1n))]);
  const pivots = reduce(m, vars.length);
  if (m.some((r) => r.slice(0, -1).every((v) => v.n === 0n) && r.at(-1).n !== 0n)) return { solutions: 'none', note: 'the equations contradict each other' };
  if (pivots.length === vars.length) return { solutions: 'one', ...Object.fromEntries(vars.map((v, i) => [v, m[i].at(-1)]).map(([v, r]) => { const o = show(r); return [v, o.exact ? o : o.value]; })) };
  const free = vars.filter((_, i) => !pivots.includes(i));
  const say = (row) => { const terms = free.map((v) => [v, mul(row[vars.indexOf(v)], rat(-1n))]).filter(([, k]) => k.n !== 0n); const c = row.at(-1); return [...(c.n !== 0n || !terms.length ? [plainR(c)] : []), ...terms.map(([v, k]) => (k.d === 1n && abs(k.n) === 1n ? `${k.n < 0n ? '-' : ''}${v}` : `${k.d === 1n ? plainR(k) : `(${plainR(k)})`}*${v}`))].join(' + ').replace(/\+ -/g, '- '); };
  return { solutions: 'infinitely many', free, ...Object.fromEntries(pivots.map((c, i) => [vars[c], say(m[i])])) };
}

// ---- matrices and vectors --------------------------------------------------------------------------------------------------------
function grid(source, name) { // rows by ; or a new line, cells by spaces or commas; a cell may be a sum without spaces (1/2, sqrt(3))
  if (!source) throw new Error(`${name} is needed, rows separated by ;, like 1 2; 3 4 (a vector: 1 2 3)`);
  const rows = source.replace(/^\s*\[|\]\s*$/g, '').replace(/\]\s*,?\s*\[/g, ';').replace(/[[\]]/g, '').split(/[;\n]+/).map((r) => r.trim()).filter(Boolean).map((r) => r.split(/\s*,\s*|\s+/).filter(Boolean).map((c) => work(parse(c), Object.create(null), {})));
  if (!rows.length || rows.some((r) => r.length !== rows[0].length)) throw new Error(`the rows of ${name} are not equally long`);
  if (rows.length > 8 || rows[0].length > 8) throw new Error('at most 8 by 8');
  return rows;
}
const cell = (v) => { const o = show(v); return o.exact ?? o.value; };
const near0 = (v) => (isRat(v) ? v.n === 0n : Math.abs(v) < 1e-12);
const flip = (m) => m[0].map((_, j) => m.map((r) => r[j]));
const times = (a, b) => { if (a[0].length !== b.length) throw new Error(`a has ${a[0].length} columns and b ${b.length} rows: they must be equal`); return a.map((r) => flip(b).map((c) => r.map((v, i) => mul(v, c[i])).reduce((x, y) => add(x, y)))); };
function elim(m) { // determinant, and the inverse beside it
  const n = m.length;
  let det = rat(1n);
  const w = m.map((r, i) => [...r, ...r.map((_, j) => rat(i === j ? 1n : 0n))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c; i < n; i++) if (Math.abs(num(w[i][c])) > Math.abs(num(w[p][c]))) p = i;
    if (near0(w[p][c])) return { det: rat(0n), inverse: null };
    if (p !== c) { [w[p], w[c]] = [w[c], w[p]]; det = mul(det, rat(-1n)); }
    const k = w[c][c]; det = mul(det, k); w[c] = w[c].map((v) => div(v, k));
    for (let i = 0; i < n; i++) if (i !== c && num(w[i][c]) !== 0) { const f = w[i][c]; w[i] = w[i].map((v, j) => add(v, mul(f, w[c][j]), -1n)); }
  }
  return { det, inverse: w.map((r) => r.slice(n)) };
}
function matrix(source) {
  const a = grid(source, 'a'), what = arg('do') ?? 'about', out = { do: what };
  const b = () => grid(arg('b'), 'b');
  const square = () => { if (a.length !== a[0].length) throw new Error(`${what} needs a square matrix`); return a; };
  const print = (m) => m.map((r) => r.map(cell));
  const vec = (m, n) => { if (m.length > 1 && m[0].length > 1) throw new Error(`${what} works on vectors: ${n} is a matrix`); return m.length === 1 ? m[0] : m.map((r) => r[0]); };
  const dot = (u, v) => { if (u.length !== v.length) throw new Error('the vectors are not equally long'); return u.map((x, i) => mul(x, v[i])).reduce((x, y) => add(x, y)); };
  const len = (u) => { const q = dot(u, u); return isRat(q) ? perfect(q) ?? Math.sqrt(num(q)) : Math.sqrt(q); };
  const angle = (u, v) => { const k = num(len(u)) * num(len(v)); if (!k) throw new Error('the zero vector has no direction'); return round((Math.acos(Math.max(-1, Math.min(1, num(dot(u, v)) / k))) * 180) / Math.PI, 10); };
  const cross = (u, v) => { if (u.length !== 3 || v.length !== 3) throw new Error('cross needs two vectors of three numbers'); return [0, 1, 2].map((i) => add(mul(u[(i + 1) % 3], v[(i + 2) % 3]), mul(u[(i + 2) % 3], v[(i + 1) % 3]), -1n)); };
  if (what === 'multiply') return { ...out, result: print(times(a, b())) };
  if (what === 'add' || what === 'subtract') { const m = b(); if (m.length !== a.length || m[0].length !== a[0].length) throw new Error('a and b must have the same size'); return { ...out, result: print(a.map((r, i) => r.map((v, j) => add(v, m[i][j], what === 'add' ? 1n : -1n)))) }; }
  if (what === 'transpose') return { ...out, result: print(flip(a)) };
  if (what === 'power') { const n = Number(arg('b')); if (!Number.isInteger(n) || n < 1 || n > 50) throw new Error('power needs b, a whole number from 1 to 50'); let m = square(); for (let i = 1; i < n; i++) m = times(m, a); return { ...out, result: print(m) }; }
  if (what === 'determinant') return { ...out, value: cell(elim(square()).det) };
  if (what === 'inverse') { const { inverse } = elim(square()); if (!inverse) return { ...out, note: 'no inverse: the determinant is 0' }; return { ...out, result: print(inverse) }; }
  if (what === 'solve') { const m = b(), { inverse } = elim(square()); if (!inverse) throw new Error('the determinant is 0: write the equations out for linear'); return { ...out, result: print(times(inverse, m.length === 1 && a.length > 1 ? flip(m) : m)) }; }
  if (what === 'dot') return { ...out, value: cell(dot(vec(a, 'a'), vec(b(), 'b'))) };
  if (what === 'cross') { const c = cross(vec(a, 'a'), vec(b(), 'b')); return { ...out, result: c.map(cell), length: cell(len(c)) }; }
  if (what === 'angle') { const d = angle(vec(a, 'a'), vec(b(), 'b')); return { ...out, degrees: d, radians: round((d * Math.PI) / 180, 10) }; }
  if (what === 'project') { const u = vec(a, 'a'), v = vec(b(), 'b'), k = div(dot(u, v), dot(v, v)); return { ...out, onto: 'b', result: v.map((x) => cell(mul(k, x))) }; }
  if (a.length === 1 || a[0].length === 1) { const u = vec(a, 'a'), l = len(u); return { size: u.length, length: cell(l), ...(num(l) ? { unit: u.map((x) => cell(div(x, l))) } : {}) }; }
  const { det } = a.length === a[0].length ? elim(a) : {};
  const eigen = () => { if (a.length !== 2 || a[0].length !== 2) return {}; const tr = num(add(a[0][0], a[1][1])), d = num(det), q = tr * tr - 4 * d; return { eigenvalues: q >= -1e-12 ? [(tr - Math.sqrt(Math.max(q, 0))) / 2, (tr + Math.sqrt(Math.max(q, 0))) / 2].map((v) => round(v, 10)) : [`${round(tr / 2, 10)} - ${round(Math.sqrt(-q) / 2, 10)}i`, `${round(tr / 2, 10)} + ${round(Math.sqrt(-q) / 2, 10)}i`] }; };
  const rows = a.every((r) => r.every(isRat)) ? { rank: reduce(a.map((r) => [...r]), a[0].length).length } : {};
  return { size: `${a.length} by ${a[0].length}`, ...(det ? { determinant: cell(det), ...eigen() } : {}), ...rows };
}

// ---- measured values with an uncertainty -----------------------------------------------------------------------------------------
function uncertainty(source) {
  const list = parts(source), last = list.pop(), own = Object.create(null), used = {}, err = {};
  for (const s of list) {
    const m = /^([A-Za-z_]\w*)\s*=\s*(.+?)(?:\s*(?:±|\+\/-|\+-)\s*(.+?)(\s*%)?)?$/.exec(s);
    if (!m || has(F, m[1])) throw new Error(`"${s}": write each measurement like m = 2.50 +- 0.05 or t = 3.1 +- 2%`);
    own[m[1]] = work(parse(m[2]), own, used);
    if (m[3]) { const e = Math.abs(num(work(parse(m[3]), own, used))); err[m[1]] = m[4] ? (e / 100) * Math.abs(num(own[m[1]])) : e; }
  }
  if (!Object.keys(err).length) throw new Error('no measurement has an uncertainty: write m = 2.50 +- 0.05; ... and the formula last');
  const tree = parse(NAME.test(last) ? NAME.exec(last)[2] : last), v = num(work(tree, own, used));
  // what each one adds: the slope of the result in it times its uncertainty. Added up, this is the IB rule (add absolute uncertainties in a
  // sum, percentages in a product, times the power); in quadrature it is the usual one for independent random errors
  const share = Object.fromEntries(Object.keys(err).map((k) => [k, names(tree).has(k) ? Math.abs(slope(compile(tree, k, { ...own, [k]: undefined }, used), num(own[k]))) * err[k] : 0]));
  const d = Object.values(share).reduce((a, b) => a + b, 0), q = Math.hypot(...Object.values(share));
  if (!d) throw new Error('none of the measurements with an uncertainty is in the formula');
  const tidy = (u) => { const e = Math.floor(Math.log10(u)), one = Number(`${Math.round(Number(`${u}e${-e}`))}e${e}`), k = Math.floor(Math.log10(one)); return k >= 0 ? `${Number(`${Math.round(Number(`${v}e${-k}`))}e${k}`)} ± ${one}` : `${v.toFixed(Math.min(-k, 20))} ± ${one.toFixed(Math.min(-k, 20))}`; };
  return { value: round(v), uncertainty: round(d, 4), ...(v ? { percent: round((100 * d) / Math.abs(v), 4) } : {}), rounded: tidy(d), in_quadrature: round(q, 4), biggest_share: Object.entries(share).sort((a, b) => b[1] - a[1])[0][0], ...(Object.keys(used).length ? { constants: used } : {}) };
}

try {
  const jobs = { expr: calc, equation: solve, equations: linear, a: matrix, measured: uncertainty };
  const which = Object.keys(jobs).find((k) => arg(k));
  if (!which) throw new Error('give a formula');
  console.log(JSON.stringify(jobs[which](arg(which))));
} catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
