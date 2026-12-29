// Constant acceleration (give three of s, u, v, a, t) or a throw (speed, angle, height). SI units; g is 9.81 unless given.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const number = (k, or) => { const t = arg(k); if (t === undefined) return or; const v = Number(t.replace(/%$/, '')); if (!Number.isFinite(v)) throw new Error(`${k} must be a number, like 1234.5`); return v; };
const round = (x, sig = 12) => { const r = Number(x.toPrecision(sig)); return r === 0 ? 0 : r; };

function suvat(k) {
  const have = Object.entries(k).filter(([, v]) => v !== undefined).map(([n]) => n);
  if (have.length !== 3) throw new Error('give exactly three of s, u, v, a, t (metres and seconds), or speed and angle for a throw');
  if (k.t < 0) throw new Error('t cannot be negative');
  const out = [];
  const roots = (a, b, c) => { if (!a) return b ? [-c / b] : []; const d = b * b - 4 * a * c; if (d < -1e-12 * b * b) return []; const q = Math.sqrt(Math.max(0, d)); return [...new Set([(-b - q) / (2 * a), (-b + q) / (2 * a)])]; };
  const add = (x) => { const all = Object.values(x); if (!all.every(Number.isFinite) || x.t < -1e-12) return; const near = (p, q) => Math.abs(p - q) <= 1e-7 * Math.max(1, Math.abs(p), Math.abs(q)); if (!near(x.v, x.u + x.a * x.t) || !near(x.s, x.u * x.t + (x.a * x.t * x.t) / 2) || Object.keys(k).some((n) => k[n] !== undefined && !near(k[n], x[n]))) return; if (!out.some((y) => near(y.t, x.t) && near(y.v, x.v) && near(y.u, x.u))) out.push(x); };
  let { s, u, v, a, t } = k;
  const is = (...n) => n.every((x) => have.includes(x));
  if (is('u', 'v', 'a')) { if (!a) throw new Error('without acceleration u and v say nothing about the time'); t = (v - u) / a; add({ s: ((u + v) / 2) * t, u, v, a, t }); }
  else if (is('u', 'v', 't')) add({ s: ((u + v) / 2) * t, u, v, a: (v - u) / t, t });
  else if (is('u', 'a', 't')) add({ s: u * t + (a * t * t) / 2, u, v: u + a * t, a, t });
  else if (is('v', 'a', 't')) add({ s: v * t - (a * t * t) / 2, u: v - a * t, v, a, t });
  else if (is('s', 'u', 'v')) { t = (2 * s) / (u + v); add({ s, u, v, a: (v - u) / t, t }); }
  else if (is('s', 'u', 't')) { a = (2 * (s - u * t)) / (t * t); add({ s, u, v: u + a * t, a, t }); }
  else if (is('s', 'v', 't')) { u = (2 * s) / t - v; add({ s, u, v, a: (v - u) / t, t }); }
  else if (is('s', 'a', 't')) { u = s / t - (a * t) / 2; add({ s, u, v: u + a * t, a, t }); }
  else if (is('s', 'u', 'a')) for (const x of roots(a / 2, u, -s)) add({ s, u, v: u + a * x, a, t: x });
  else for (const x of roots(-a / 2, v, -s)) add({ s, u: v - a * x, v, a, t: x });
  if (!out.length) throw new Error('no motion fits these values');
  const show = (x) => Object.fromEntries(Object.entries(x).map(([n, w]) => [n, round(w, 10)]));
  return out.length === 1 ? show(out[0]) : { note: 'two answers fit: the first and the second time it is there', answers: out.sort((x, y) => x.t - y.t).map(show) };
}
function throwIt(speed, angle, h, g) {
  if (!(speed >= 0) || !(h >= 0) || !(g > 0) || Math.abs(angle) > 90) throw new Error('speed and height from 0 up, angle from -90 to 90 degrees');
  const x = Math.abs(angle) === 90 ? 0 : speed * Math.cos((angle * Math.PI) / 180), y = speed * Math.sin((angle * Math.PI) / 180), t = (y + Math.sqrt(y * y + 2 * g * h)) / g, down = Math.sqrt(y * y + 2 * g * h);
  return { range: round(x * t, 10), time: round(t, 10), highest_point: round(h + (y > 0 ? (y * y) / (2 * g) : 0), 10), time_to_highest: round(Math.max(0, y / g), 10), speed_x: round(x, 10), speed_y_start: round(y, 10), impact_speed: round(Math.hypot(x, down), 10), impact_angle_below_horizontal: round((Math.atan2(down, x) * 180) / Math.PI, 10), g, note: 'no air resistance' };
}
function main() {
  const speed = number('speed');
  if (speed !== undefined || arg('angle') !== undefined) { if (speed === undefined) throw new Error('a throw needs speed'); return throwIt(speed, number('angle', 0), number('height', 0), number('g', 9.81)); }
  return suvat(Object.fromEntries(['s', 'u', 'v', 'a', 't'].map((k) => [k, number(k)])));
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
