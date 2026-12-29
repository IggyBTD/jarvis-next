// Real chance, which a language model cannot make up: numbers, dice, a pick from a list, an order.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const below = (n) => Math.floor(Math.random() * n);
const shuffle = (l) => { for (let i = l.length - 1; i > 0; i--) { const j = below(i + 1); [l[i], l[j]] = [l[j], l[i]]; } return l; };
function main() {
  const count = number('count');
  if (count !== undefined && !(Number.isInteger(count) && count >= 1 && count <= 200)) throw new Error('count is a whole number from 1 to 200');
  const dice = arg('dice'), list = arg('list');
  if (dice) { const m = /^(\d{0,3})d(\d{1,4})$/i.exec(dice); if (!m || !+m[2] || (m[1] && !+m[1])) throw new Error('dice are written like 2d6'); const rolls = Array.from({ length: Number(m[1] || 1) }, () => below(+m[2]) + 1); return { dice, rolls, total: rolls.reduce((a, b) => a + b, 0) }; }
  if (list) {
    const items = list.split(/[;\n]/.test(list) ? /[;\n]+/ : /,+/).map((s) => s.trim()).filter(Boolean);
    if (items.length < 2) throw new Error('list needs at least two things, separated by commas');
    if (count === undefined) return { order: shuffle(items) };
    if (count > items.length) throw new Error(`only ${items.length} things to pick from`);
    const got = shuffle(items).slice(0, count); return { picked: count === 1 ? got[0] : got };
  }
  const from = number('from', 1), to = number('to');
  if (to === undefined || !Number.isInteger(from) || !Number.isInteger(to) || to < from || to - from > 1e9) throw new Error('give a list, dice like 2d6, or from and to as whole numbers');
  const n = count ?? 1, unique = arg('unique') === 'true';
  if (!unique) { const got = Array.from({ length: n }, () => from + below(to - from + 1)); return { numbers: n === 1 ? got[0] : got }; }
  if (n > to - from + 1) throw new Error('there are not that many different numbers');
  const seen = new Set(); while (seen.size < n) seen.add(from + below(to - from + 1));
  return { numbers: [...seen] };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
