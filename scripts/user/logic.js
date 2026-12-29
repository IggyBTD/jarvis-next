// Truth table, simplest form and equivalence of a logic expression (IB Computer Science: and, or, not, xor, nand, nor). Pure: no imports, no files.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const WORDS = { and: '&', or: '|', not: '!', xor: '^', nand: 'nand', nor: 'nor', implies: '>', iff: '=', true: '1', false: '0' };
const SIGNS = { '·': '&', '.': '&', '*': '&', '∧': '&', '&&': '&', '&': '&', '+': '|', '∨': '|', '||': '|', '|': '|', '!': '!', '¬': '!', '~': '!', '⊕': '^', '^': '^', '->': '>', '=>': '>', '→': '>', '⇒': '>', '<->': '=', '<=>': '=', '↔': '=', '==': '=', '(': '(', ')': ')', "'": "'", 1: '1', 0: '0' };
function parse(source) {
  const toks = [];
  const re = /\s*(?:([A-Za-z_]\w*)|(<->|<=>|&&|\|\||->|=>|==|[·.*∧&+∨|!¬~⊕^→⇒↔()'01])|(\S))/y;
  const s = source.trimEnd();
  for (let i = 0; i < s.length;) { re.lastIndex = i; const m = re.exec(s); i = re.lastIndex; if (m[3]) throw new Error(`unexpected "${m[3]}"`); toks.push(m[1] ? WORDS[m[1].toLowerCase()] ?? { v: m[1] } : SIGNS[m[2]]); }
  let p = 0;
  const level = (next, ops, make) => () => { let l = next(); while (ops.includes(toks[p])) { const o = toks[p++]; l = make(o, l, next()); } return l; };
  const two = (o, a, b) => [o, a, b];
  function not() {
    if (toks[p] === '!') { p += 1; return ['!', not()]; }
    const t = toks[p++];
    let x;
    if (t === '(') { x = iff(); if (toks[p++] !== ')') throw new Error('a ) is missing'); } else if (t === '1' || t === '0') x = [t]; else if (t?.v) x = ['id', t.v]; else throw new Error('the expression ends too early or has two operators in a row');
    while (toks[p] === "'") { p += 1; x = ['!', x]; } // A' is not A
    return x;
  }
  const and = level(not, ['&', 'nand'], two), xor = level(and, ['^'], two), or = level(xor, ['|', 'nor'], two);
  const then = () => { const l = or(); if (toks[p] !== '>') return l; p += 1; return ['>', l, then()]; };
  const iff = level(then, ['='], two);
  if (!toks.length) throw new Error('expr is needed, like (A and not B) or C');
  const t = iff();
  if (p < toks.length) throw new Error(toks[p].v ? `put an operator before ${toks[p].v}: A and B, not AB` : `unexpected "${toks[p]}"`);
  return t;
}
const names = ([op, a, b], out = new Set()) => { if (op === 'id') out.add(a); else { if (a) names(a, out); if (b) names(b, out); } return out; };
function value([op, a, b], v) {
  if (op === 'id') return v[a];
  if (op === '1' || op === '0') return op === '1';
  const l = value(a, v);
  if (op === '!') return !l;
  const r = value(b, v);
  return { '&': l && r, '|': l || r, '^': l !== r, nand: !(l && r), nor: !(l || r), '>': !l || r, '=': l === r }[op];
}
const rowOf = (vars, i) => Object.fromEntries(vars.map((n, k) => [n, !!((i >> (vars.length - 1 - k)) & 1)]));
// Quine-McCluskey: the shortest sum of products (all prime terms, then the smallest cover that is found by trying)
function simplest(vars, ones) {
  if (!ones.length) return '0';
  if (ones.length === 2 ** vars.length) return '1';
  let level = ones.map((m) => ({ bits: m, mask: 0 }));
  const primes = [];
  while (level.length) {
    const next = new Map(), used = new Set();
    level.forEach((x, i) => level.forEach((y, j) => { if (j <= i || x.mask !== y.mask) return; const d = x.bits ^ y.bits; if (d & (d - 1)) return; used.add(i); used.add(j); next.set(`${x.bits & ~d}/${x.mask | d}`, { bits: x.bits & ~d, mask: x.mask | d }); }));
    level.forEach((x, i) => { if (!used.has(i)) primes.push(x); });
    level = [...next.values()];
  }
  const covers = (q, m) => (m & ~q.mask) === q.bits, size = (q) => vars.length - q.mask.toString(2).replace(/0/g, '').length;
  let best = null;
  const seek = (left, chosen) => {
    if (best && chosen.length >= best.length) { if (chosen.length > best.length || left.length) return; }
    if (!left.length) { const cost = (l) => l.reduce((n, q) => n + size(q), 0); if (!best || chosen.length < best.length || cost(chosen) < cost(best)) best = chosen; return; }
    const m = left.reduce((a, b) => (primes.filter((q) => covers(q, a)).length <= primes.filter((q) => covers(q, b)).length ? a : b));
    for (const q of primes.filter((x) => covers(x, m)).sort((x, y) => size(x) - size(y))) seek(left.filter((x) => !covers(q, x)), [...chosen, q]);
  };
  seek(ones, []);
  const term = (q) => vars.map((n, k) => { const b = 1 << (vars.length - 1 - k); return q.mask & b ? null : q.bits & b ? n : `not ${n}`; }).filter(Boolean).join(' and ');
  return best.map((q) => (best.length > 1 && size(q) > 1 ? `(${term(q)})` : term(q))).sort().join(' or ');
}
function main() {
  const t = parse(arg('expr') ?? ''), other = arg('same_as') ? parse(arg('same_as')) : null;
  const vars = [...new Set([...names(t), ...(other ? names(other) : [])])].sort();
  if (vars.length > 5) throw new Error('at most 5 variables');
  const rows = Array.from({ length: 2 ** vars.length }, (_, i) => rowOf(vars, i));
  if (other) { const at = rows.find((v) => value(t, v) !== value(other, v)); return at ? { equivalent: false, differs_when: Object.fromEntries(Object.entries(at).map(([k, v]) => [k, Number(v)])) } : { equivalent: true }; }
  const ones = rows.map((v, i) => (value(t, v) ? i : -1)).filter((i) => i >= 0);
  return { table: [[...vars, 'result'].join(' '), ...rows.map((v) => [...vars.map((n) => Number(v[n])), Number(value(t, v))].join(' '))], true_in: `${ones.length} of ${rows.length} rows`, simplest: simplest(vars, ones) };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
