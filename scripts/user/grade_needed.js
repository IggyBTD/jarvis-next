// The weighted average of marks so far and what is needed in the rest for a target.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

function main() {
  const done = (arg('done') ?? '').split(/[;,\n]+/).filter((s) => s.trim()).map((s) => { const m = /^\s*(-?\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*%?\s*(?:@|x|weight|with|worth)\s*(\d+(?:\.\d+)?)\s*(%?)\s*$/i.exec(s); if (!m) throw new Error(`"${s.trim()}": write each mark with its weight, like 80 @ 40; 13/20 @ 20`); if (m[2] !== undefined && !Number(m[2])) throw new Error(`"${s.trim()}": a mark out of 0 is no mark`); return { mark: m[2] ? (100 * m[1]) / m[2] : Number(m[1]), weight: Number(m[3]), percent: !!m[4] }; });
  if (!done.length) throw new Error('done is needed: marks with their weight, like 80 @ 40; 65 @ 20');
  const w = done.reduce((a, d) => a + d.weight, 0), points = done.reduce((a, d) => a + d.mark * d.weight, 0);
  if (!(w > 0)) throw new Error('the weights add up to 0');
  // weights like 0.4 and 0.2 are parts of 1; written with %, or adding up to more than 1, they are parts of 100
  const whole = w <= 1 + 1e-9 && !done.some((d) => d.percent) ? 1 : 100;
  let given = number('left');
  if (whole === 1 && given !== undefined && (given > 1 || arg('left').endsWith('%'))) given /= 100;
  const target = number('target'), left = given ?? (w < whole ? round(whole - w) : 0), out = { average_so_far: round(points / w, 10), weight_done: round(w), weight_left: round(left) };
  if (target === undefined) return out;
  if (!(left > 0)) return { ...out, target, reached: points / w >= target };
  const need = (target * (w + left) - points) / left;
  return { ...out, target, needed_in_the_rest: round(need, 10), ...(need > 100 ? { note: 'not possible any more: it would take more than 100' } : need <= 0 ? { note: 'already certain' } : {}), highest_possible: round((points + 100 * left) / (w + left), 10) };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
