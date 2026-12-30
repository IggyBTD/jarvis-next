// Complex numbers: a sum like (1+2i)/(3-i), or 2cis(30), and with roots all n-th roots. Pure: no imports, no files.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const C = (re, im = 0) => ({ re, im });
const mul = (a, b) => C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const div = (a, b) => { const d = b.re * b.re + b.im * b.im; if (!d) throw new Error('division by zero'); return C((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
const size = (z) => Math.hypot(z.re, z.im), turn = (z) => Math.atan2(z.im, z.re);
const principal = (z) => Math.atan2(z.im || 0, z.re); // for principal values: a -0 would put -4 at -180 degrees, and its root at -2i
const polar = (r, t) => C(r * Math.cos(t), r * Math.sin(t));
function pow(a, b) {
  if (!b.im && Number.isInteger(b.re) && Math.abs(b.re) <= 200) { let r = C(1); for (let i = 0; i < Math.abs(b.re); i++) r = mul(r, a); return b.re < 0 ? div(C(1), r) : r; }
  if (!size(a)) { if (b.re < 0) throw new Error('division by zero'); return C(0); }
  const l = C(Math.log(size(a)), principal(a)), e = mul(b, l);
  return polar(Math.exp(e.re), e.im); // the principal value
}
const F = { conj: (z) => C(z.re, -z.im), abs: (z) => C(size(z)), re: (z) => C(z.re), im: (z) => C(z.im), arg: (z) => C((principal(z) * 180) / Math.PI), cis: (z) => polar(Math.exp(-(z.im * Math.PI) / 180), (z.re * Math.PI) / 180), sqrt: (z) => polar(Math.sqrt(size(z)), principal(z) / 2), exp: (z) => polar(Math.exp(z.re), z.im) }; // angles in degrees
function read(source) {
  const toks = source.replace(/−/g, '-').match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[A-Za-z]+|[-+*/^(),]|\S/g) ?? [];
  let p = 0;
  const sum = () => { let l = term(); while (toks[p] === '+' || toks[p] === '-') { const s = toks[p++] === '+' ? 1 : -1, r = term(); l = C(l.re + s * r.re, l.im + s * r.im); } return l; };
  const term = () => { let l = sign(); for (;;) { if (toks[p] === '*') { p += 1; l = mul(l, sign()); } else if (toks[p] === '/') { p += 1; l = div(l, sign()); } else if (toks[p] === '(' || /^[A-Za-z]/.test(toks[p] ?? '')) l = mul(l, power()); else return l; } };
  const sign = () => { if (toks[p] === '-') { p += 1; const v = sign(); return C(-v.re, -v.im); } if (toks[p] === '+') { p += 1; return sign(); } return power(); };
  const power = () => { const b = atom(); if (toks[p] !== '^') return b; p += 1; return pow(b, sign()); };
  function atom() {
    const t = toks[p++];
    if (t === undefined) throw new Error('the expression ends too early');
    if (/^[\d.]/.test(t)) return C(Number(t));
    if (t === '(') { const v = sum(); if (toks[p++] !== ')') throw new Error('a ) is missing'); return v; }
    if (t === 'i' || t === 'j') return C(0, 1);
    if (t === 'pi') return C(Math.PI);
    if (t === 'e') return C(Math.E);
    if (!Object.hasOwn(F, t)) throw new Error(`unexpected "${t}"; known: i, pi, e, ${Object.keys(F).join(', ')}`);
    if (toks[p++] !== '(') throw new Error(`${t} needs brackets`);
    const v = sum(); if (toks[p++] !== ')') throw new Error('a ) is missing');
    return F[t](v);
  }
  const v = sum();
  if (p < toks.length) throw new Error(`unexpected "${toks[p]}"`);
  return v;
}
function say(z) {
  const near = Math.max(size(z), 1e-300) * 1e-14, re = Math.abs(z.re) < near ? 0 : round(z.re, 10), im = Math.abs(z.im) < near ? 0 : round(z.im, 10);
  if (!Number.isFinite(re) || !Number.isFinite(im)) throw new Error('the number is too large');
  return { value: !im ? String(re) : `${re ? `${re} ${im < 0 ? '-' : '+'} ` : im < 0 ? '-' : ''}${Math.abs(im) === 1 ? '' : Math.abs(im)}i`, modulus: round(size(z), 10), argument_degrees: size(z) ? round((im ? turn(z) * 180 : re < 0 ? 180 * Math.PI : 0) / Math.PI, 10) : null };
}
function main() {
  const z = read(arg('z') ?? ''), n = number('roots');
  if (n === undefined) return { ...say(z), conjugate: say(F.conj(z)).value };
  if (!Number.isInteger(n) || n < 2 || n > 24) throw new Error('roots must be a whole number from 2 to 24');
  return { of: say(z).value, roots: Array.from({ length: n }, (_, k) => say(polar(size(z) ** (1 / n), (turn(z) + 2 * Math.PI * k) / n))) };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
