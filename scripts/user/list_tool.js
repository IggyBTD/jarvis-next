// Lists done by a program and not by eye: sort, remove doubles, count, compare two. Pure: no imports, no files.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const split = (t) => { const s = t ?? ''; return s.split(s.includes('\n') ? /\n+/ : s.includes(';') ? /;+/ : /,+/).map((x) => x.trim()).filter(Boolean); };
const key = (x) => x.normalize('NFC').toLowerCase();
const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const asNumber = (x) => (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(x) ? Number(x) : NaN);
function main() {
  const a = split(arg('a')), b = split(arg('b')), what = arg('do') ?? 'sort';
  if (!a.length) throw new Error('a is needed: things separated by commas, ; or new lines');
  const uniq = (l) => { const seen = new Set(); return l.filter((x) => !seen.has(key(x)) && seen.add(key(x))); };
  const inside = (l) => { const s = new Set(l.map(key)); return (x) => s.has(key(x)); };
  const sort = (l) => { const n = l.map(asNumber); return n.every((v) => !Number.isNaN(v)) ? [...l].sort((x, y) => asNumber(x) - asNumber(y)) : [...l].sort(order.compare); };
  const two = (f) => { if (!b.length) throw new Error(`${what} needs a second list, b`); return f(); };
  const say = (l) => ({ do: what, count: l.length, result: l });
  if (what === 'sort') return say(sort(a));
  if (what === 'reverse') return say(sort(a).reverse());
  if (what === 'unique') { const u = uniq(a); return { ...say(u), removed: a.length - u.length }; }
  if (what === 'count') { const c = new Map(); a.forEach((x) => c.set(key(x), { item: c.get(key(x))?.item ?? x, times: (c.get(key(x))?.times ?? 0) + 1 })); return { do: what, count: a.length, different: c.size, result: [...c.values()].sort((x, y) => y.times - x.times || order.compare(x.item, y.item)) }; }
  if (what === 'compare') return two(() => ({ do: what, in_both: uniq(a.filter(inside(b))), only_in_a: uniq(a.filter((x) => !inside(b)(x))), only_in_b: uniq(b.filter((x) => !inside(a)(x))), same_order: a.length === b.length && a.every((x, i) => key(x) === key(b[i])) }));
  if (what === 'merge') return two(() => say(sort(uniq([...a, ...b]))));
  if (what === 'groups') { const n = number('size'); if (!Number.isInteger(n) || n < 1) throw new Error('groups needs size, how many in each'); return { do: what, result: Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n)) }; }
  throw new Error('do is sort, reverse, unique, count, compare, merge or groups');
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
