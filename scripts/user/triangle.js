// Everything about a triangle from three of its parts (sides a, b, c; angles in degrees, each opposite its side), both answers where there are two.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

const RAD = Math.PI / 180, sin = (x) => Math.sin(x * RAD), cos = (x) => Math.cos(x * RAD);
const acos = (x) => Math.acos(Math.max(-1, Math.min(1, x))) / RAD;
function main() {
  const s = ['a', 'b', 'c'].map((k) => number(k)), g = ['angle_a', 'angle_b', 'angle_c'].map((k) => number(k));
  if (s.some((v) => v !== undefined && !(v > 0))) throw new Error('a side must be larger than 0');
  if (g.some((v) => v !== undefined && !(v > 0 && v < 180))) throw new Error('an angle must be between 0 and 180 degrees');
  if ([...s, ...g].filter((v) => v !== undefined).length !== 3) throw new Error('give exactly three parts: a, b, c, angle_a, angle_b, angle_c');
  const none = () => { throw new Error('there is no such triangle'); };
  const known = (l) => l.map((v, i) => (v === undefined ? -1 : i)).filter((i) => i >= 0), [ks, kg] = [known(s), known(g)];
  const done = (sides, angles) => { const [a, b, c] = sides; return { a: round(a, 10), b: round(b, 10), c: round(c, 10), angle_a: round(angles[0], 10), angle_b: round(angles[1], 10), angle_c: round(angles[2], 10), area: round((a * b * sin(angles[2])) / 2, 10), perimeter: round(a + b + c, 10), right_angled: angles.some((x) => Math.abs(x - 90) < 1e-7) }; };
  const fromSides = ([a, b, c]) => { if (a + b <= c || b + c <= a || a + c <= b) none(); return done([a, b, c], [acos((b * b + c * c - a * a) / (2 * b * c)), acos((a * a + c * c - b * b) / (2 * a * c)), acos((a * a + b * b - c * c) / (2 * a * b))]); };
  if (ks.length === 3) return fromSides(s);
  if (!ks.length) throw new Error('three angles fix the shape and not the size: give a side');
  if (ks.length === 1) { const all = g.map((v) => v ?? 180 - g.filter((x) => x !== undefined).reduce((x, y) => x + y, 0)); if (all.some((v) => v <= 0)) none(); const k = s[ks[0]] / sin(all[ks[0]]); return done(all.map((v) => k * sin(v)), all); }
  const third = [0, 1, 2].find((i) => !ks.includes(i)), at = kg[0];
  if (at === third) { const [p, q] = ks.map((i) => s[i]), all = [...s]; all[third] = Math.sqrt(p * p + q * q - 2 * p * q * cos(g[at])); return fromSides(all); }
  // two sides and an angle that is not between them: the sine rule may leave none, one or two
  const other = ks.find((i) => i !== at), x = (s[other] * sin(g[at])) / s[at];
  if (x > 1 + 1e-12) none();
  const first = x > 1 - 1e-12 ? 90 : Math.asin(x) / RAD;
  const found = [...new Set([first, 180 - first])].filter((v, i, l) => g[at] + v < 180 - 1e-9 && !(i && Math.abs(v - l[0]) < 1e-5)).map((v) => { const angles = []; angles[at] = g[at]; angles[other] = v; angles[third] = 180 - g[at] - v; const k = s[at] / sin(g[at]), sides = [...s]; sides[third] = k * sin(angles[third]); return done(sides, angles); });
  if (!found.length) none();
  return found.length === 1 ? found[0] : { note: 'two triangles fit', triangles: found };
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
