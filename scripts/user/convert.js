// Unit conversion with a check that both units measure the same thing. Units may be combined: km/h, kg m/s^2, W/(m^2 K), l/100km.
// Pure: no imports, no files, no network, so no currencies (their rates change).
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
const round = (x) => { const r = Number(x.toPrecision(10)); return r === 0 ? 0 : r; };

// Dimensions: length, mass, time, current, temperature, amount, light, angle, information. Angle counts as one here, so that rpm to rad/s is
// right and rpm to Hz is refused instead of being wrong by 2 pi.
const DIMS = ['m', 'kg', 's', 'A', 'K', 'mol', 'cd', 'rad', 'bit'];
const d = (text) => { const v = DIMS.map(() => 0); for (const [, u, e] of text.matchAll(/([A-Za-z]+)(-?\d*)/g)) v[DIMS.indexOf(u)] = e === '' ? 1 : Number(e); return v; };
const LB = 0.45359237, FT = 0.3048, IN = 0.0254, G0 = 9.80665, YEAR = 365.25 * 86400, QE = 1.602176634e-19;
// symbol: [factor to SI, dimensions, 1 when SI prefixes go with it, other names]
const UNITS = {
  m: [1, 'm', 1, 'meter metre'], g: [1e-3, 'kg', 1, 'gram gramme'], s: [1, 's', 1, 'sec second'], A: [1, 'A', 1, 'amp ampere'], K: [1, 'K', 1, 'kelvin'], mol: [1, 'mol', 1, 'mole'], cd: [1, 'cd', 1, 'candela'],
  rad: [1, 'rad', 1, 'radian'], bit: [1, 'bit', 1, 'b'], B: [8, 'bit', 1, 'byte'],
  N: [1, 'kg m s-2', 1, 'newton'], J: [1, 'kg m2 s-2', 1, 'joule'], W: [1, 'kg m2 s-3', 1, 'watt'], Pa: [1, 'kg m-1 s-2', 1, 'pascal'], Hz: [1, 's-1', 1, 'hertz'], C: [1, 'A s', 1, 'coulomb'], V: [1, 'kg m2 s-3 A-1', 1, 'volt'],
  F: [1, 'kg-1 m-2 s4 A2', 1, 'farad'], ohm: [1, 'kg m2 s-3 A-2', 1, 'Ω'], S: [1, 'kg-1 m-2 s3 A2', 1, 'siemens'], Wb: [1, 'kg m2 s-2 A-1', 1, 'weber'], T: [1, 'kg s-2 A-1', 1, 'tesla'], H: [1, 'kg m2 s-2 A-2', 1, 'henry'],
  Bq: [1, 's-1', 1, 'becquerel'], Gy: [1, 'm2 s-2', 1, 'gray'], Sv: [1, 'm2 s-2', 1, 'sievert'],
  min: [60, 's', 0, 'minute'], h: [3600, 's', 0, 'hour hr'], day: [86400, 's', 0, 'd'], week: [604800, 's', 0, 'wk'], year: [YEAR, 's', 1, 'yr a'], month: [YEAR / 12, 's', 0, ''],
  inch: [IN, 'm', 0, 'in inches "'], ft: [FT, 'm', 0, "foot feet '"], yd: [0.9144, 'm', 0, 'yard'], mi: [1609.344, 'm', 0, 'mile'], nmi: [1852, 'm', 0, 'nauticalmile'], angstrom: [1e-10, 'm', 0, 'Å'], au: [149597870700, 'm', 0, 'AU astronomicalunit'],
  ly: [299792458 * YEAR, 'm', 0, 'lightyear'], pc: [(648000 / Math.PI) * 149597870700, 'm', 1, 'parsec'],
  mph: [1609.344 / 3600, 'm s-1', 0, ''], kph: [1 / 3.6, 'm s-1', 0, 'kmh'], knot: [1852 / 3600, 'm s-1', 0, 'kn kt'],
  t: [1000, 'kg', 1, 'tonne ton_metric'], lb: [LB, 'kg', 0, 'lbs pound'], oz: [LB / 16, 'kg', 0, 'ounce'], stone: [14 * LB, 'kg', 0, 'st'], ton_us: [2000 * LB, 'kg', 0, 'shortton'], ton_uk: [2240 * LB, 'kg', 0, 'longton'], u: [1.66053906892e-27, 'kg', 0, 'amu Da'],
  l: [1e-3, 'm3', 1, 'L litre liter'], ha: [1e4, 'm2', 0, 'hectare'], acre: [4046.8564224, 'm2', 0, ''], gal: [231 * IN ** 3, 'm3', 0, 'gallon gal_us gallon_us'], gal_uk: [4.54609e-3, 'm3', 0, 'gallon_uk'],
  pint: [28.875 * IN ** 3, 'm3', 0, 'pint_us'], pint_uk: [5.6826125e-4, 'm3', 0, ''], floz: [(231 / 128) * IN ** 3, 'm3', 0, 'fl_oz floz_us'], cup: [(231 / 16) * IN ** 3, 'm3', 0, 'cup_us'], tbsp: [(231 / 256) * IN ** 3, 'm3', 0, 'tablespoon'], tsp: [(231 / 768) * IN ** 3, 'm3', 0, 'teaspoon'],
  cal: [4.184, 'kg m2 s-2', 1, 'calorie'], eV: [QE, 'kg m2 s-2', 1, 'electronvolt'], BTU: [1055.05585262, 'kg m2 s-2', 0, 'btu'], hp: [550 * FT * LB * G0, 'kg m2 s-3', 0, 'horsepower'], cv: [75 * G0, 'kg m2 s-3', 0, 'ps metric_hp'],
  Wh: [3600, 'kg m2 s-2', 1, ''], Ah: [3600, 'A s', 1, ''],
  bar: [1e5, 'kg m-1 s-2', 1, ''], atm: [101325, 'kg m-1 s-2', 0, 'atmosphere'], mmHg: [133.322387415, 'kg m-1 s-2', 0, ''], torr: [101325 / 760, 'kg m-1 s-2', 0, 'Torr'], psi: [(LB * G0) / IN ** 2, 'kg m-1 s-2', 0, ''],
  lbf: [LB * G0, 'kg m s-2', 0, ''], kgf: [G0, 'kg m s-2', 0, ''], dyn: [1e-5, 'kg m s-2', 0, 'dyne'], erg: [1e-7, 'kg m2 s-2', 0, ''], gauss: [1e-4, 'kg s-2 A-1', 0, ''], Ci: [3.7e10, 's-1', 1, 'curie'],
  deg: [Math.PI / 180, 'rad', 0, 'degree °'], arcmin: [Math.PI / 10800, 'rad', 0, ''], arcsec: [Math.PI / 648000, 'rad', 0, ''], rev: [2 * Math.PI, 'rad', 0, 'revolution turn'], rpm: [Math.PI / 30, 'rad s-1', 0, ''],
  bps: [1, 'bit s-1', 1, ''], mpg: [1609.344 / (231 * IN ** 3), 'm-2', 0, 'mpg_us'], mpg_uk: [1609.344 / 4.54609e-3, 'm-2', 0, ''],
};
const PREFIX = { da: 1e1, Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Q: 1e30, R: 1e27, Y: 1e24, Z: 1e21, E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, d: 1e-1, c: 1e-2, m: 1e-3, u: 1e-6, µ: 1e-6, μ: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, a: 1e-18, z: 1e-21, y: 1e-24 };
const LONG = { kilo: 1e3, mega: 1e6, giga: 1e9, tera: 1e12, hecto: 1e2, deci: 1e-1, centi: 1e-2, milli: 1e-3, micro: 1e-6, nano: 1e-9, pico: 1e-12 };
const ALIAS = new Map(), WORD = new Map(); // symbols keep their case (mW is not MW); words of four letters and more do not
for (const [sym, [f, dims, prefixes, more]] of Object.entries(UNITS)) for (const n of [sym, ...more.split(' ').filter(Boolean)]) { const unit = { f, dims: d(dims), prefixes, short: n === sym || n.length < 4 }; ALIAS.set(n, unit); if (n.length >= 3) WORD.set(n.toLowerCase(), unit); }

function unit(name) {
  const plain = ALIAS.get(name);
  if (plain) return plain;
  for (const [p, k] of Object.entries(PREFIX)) if (name.startsWith(p)) { const u = ALIAS.get(name.slice(p.length)); if (u?.prefixes && u.short && (!p.endsWith('i') || u.dims[8] === 1)) {
    // "mb" is written for megabytes and "pt" for pints: a millibit or a picotonne is never meant, and would be answered without a word
    if (k < 1 && (u.dims[8] === 1 || u === ALIAS.get('t'))) throw new Error(`"${name}" would be a ${p}-${name.slice(p.length)}: write Mb or MB for mega, kt or Mt, pint or pint_uk`);
    return { f: u.f * k, dims: u.dims };
  } }
  if (/^[A-Za-z]{2,}s$/.test(name) && name.length < 5) { try { return unit(name.slice(0, -1)); } catch { /* not kgs or hrs */ } }
  const low = name.toLowerCase();
  for (const w of [low, low.replace(/s$/, ''), low.replace(/es$/, '')]) {
    if (WORD.has(w)) return WORD.get(w);
    for (const [p, k] of Object.entries(LONG)) if (w.startsWith(p)) { const u = WORD.get(w.slice(p.length)); if (u?.prefixes) return { f: u.f * k, dims: u.dims }; }
  }
  if (/^(?:eur|usd|gbp|euros?|dollars?|pounds?_sterling|jpy|chf|[€$£])$/i.test(name)) throw new Error('currency rates change every day: look the rate up instead');
  throw new Error(`unknown unit "${name.slice(0, 30)}" (symbols are case sensitive, a ton needs to be t, ton_us or ton_uk, and units combine like kg m/s^2)`);
}

// A temperature on a scale with its own zero: only when it stands alone. Inside a compound (J/(kg C)) a degree is a step.
const scale = (t) => ({ c: 'C', degc: 'C', '°c': 'C', celsius: 'C', centigrade: 'C', f: 'F', degf: 'F', '°f': 'F', fahrenheit: 'F', k: 'K', kelvin: 'K', kelvins: 'K' })[t.toLowerCase().replace(/^(?:degrees?|deg)\s+/, '').replace(/\s+/g, '')];
const toK = { C: (x) => x + 273.15, F: (x) => ((x + 459.67) * 5) / 9, K: (x) => x }, fromK = { C: (k) => k - 273.15, F: (k) => (k * 9) / 5 - 459.67, K: (k) => k };
const ZERO = { C: -273.15, F: -459.67, K: 0 };

function read(text) { // "kg m/s^2" -> { f, dims }
  const toks = text.replace(/²/g, '^2').replace(/³/g, '^3').replace(/⁻¹/g, '^-1').replace(/⁻²/g, '^-2').replace(/\bper\b/gi, '/').replace(/\blight[- ]years?\b/gi, 'ly').replace(/\bnautical miles?\b/gi, 'nmi').replace(/\bfl\.? oz\b/gi, 'floz').replace(/\bmetric tons?\b/gi, 't').replace(/\bsq(?:uare|\.)?\s+([A-Za-z]+)/gi, '$1^2').replace(/\bcu(?:bic|\.)?\s+([A-Za-z]+)/gi, '$1^3').replace(/(?<![A-Za-z])([kM]?)Nm(?![A-Za-z\d^])/g, '($1N m)').replace(/[·×⋅]/g, '*').replace(/\*\*/g, '^').match(/\d+\.?\d*(?:e[+-]?\d+)?|[A-Za-zµμΩÅ°_"']+|[-+^*/().]|\S/g) ?? [];
  let p = 0;
  const times = (a, b, s) => ({ f: a.f * b.f ** s, dims: a.dims.map((v, i) => v + s * b.dims[i]) });
  function all(closing) {
    let r = { f: 1, dims: DIMS.map(() => 0) }, s = 1, any = false;
    while (p < toks.length && toks[p] !== ')') {
      if (toks[p] === '*' || toks[p] === '.') { p += 1; s = 1; } else if (toks[p] === '/') { p += 1; s = -1; }
      let u = one();
      if (toks[p] === '^' || /^[-+]?\d+$/.test(toks[p] ?? '') || (toks[p] === '-' && /^\d+$/.test(toks[p + 1] ?? ''))) { // m^2, m2, s-1
        if (toks[p] === '^') p += 1;
        const paren = toks[p] === '('; if (paren) p += 1;
        const sign = toks[p] === '-' ? -1 : 1; if (/^[-+]$/.test(toks[p])) p += 1;
        const e = Number(toks[p++]); if (paren && toks[p++] !== ')') throw new Error(`missing ")" in "${text}"`);
        if (!Number.isInteger(e) || e > 12) throw new Error(`bad power in "${text}"`);
        u = { f: u.f ** (sign * e), dims: u.dims.map((v) => v * sign * e) };
      }
      r = times(r, u, s); any = true; // after a slash the next one alone is divided; J/kg K is refused below
      if (s === -1 && p < toks.length && !['*', '/', ')', '.'].includes(toks[p])) throw new Error(`"${text}" can mean two things: write J/(kg K) with brackets`);
    }
    if (!any) throw new Error(`no unit in "${text}"`);
    if (closing && toks[p] !== ')') throw new Error(`missing ")" in "${text}"`);
    return r;
  }
  function one() {
    const t = toks[p++];
    if (t === '(') { const r = all(true); p += 1; return r; }
    if (t !== undefined && /^\d/.test(t)) { const f = Number(t); if (f <= 0) throw new Error(`bad number in "${text}"`); const next = toks[p]; const n = { f, dims: DIMS.map(() => 0) }; return next && /^[A-Za-zµμΩÅ]/.test(next) ? times(n, one(), 1) : n; } // 100km
    if (t === undefined || !/^[A-Za-zµμΩÅ°"']/.test(t)) throw new Error(`"${text}" is not a unit`);
    if (/^(?:°[CF]|deg[CF])$/.test(t)) return { f: t.endsWith('F') ? 5 / 9 : 1, dims: d('K') };
    return unit(t);
  }
  const r = all(false);
  if (p < toks.length) throw new Error(`unexpected ")" in "${text}"`);
  return r;
}
const name = (dims) => { const part = (s) => DIMS.map((u, i) => [u, s * dims[i]]).filter(([, e]) => e > 0).map(([u, e]) => (e === 1 ? u : `${u}^${e}`)); const [a, b] = [part(1), part(-1)]; return `${a.join(' ') || '1'}${b.length ? `/${b.length > 1 ? `(${b.join(' ')})` : b[0]}` : ''}`; };

function main() {
  const text = arg('value') ?? '1', from = arg('from'), to = arg('to');
  const value = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
  if (!Number.isFinite(value)) throw new Error(`value must be a number with a point for decimals, got "${text.slice(0, 40)}"`);
  if (!from) throw new Error('from is needed, like km/h');
  const [a, b] = [scale(from), to ? scale(to) : 'K'];
  if (a && b) {
    if (value < ZERO[a]) throw new Error(`${value} is below absolute zero (${ZERO[a]})`);
    return { value, from, result: round(fromK[b](toK[a](value))), to: to ?? 'K' };
  }
  let x = read(from);
  if (!to) return { value, from, result: round(value * x.f), to: name(x.dims) };
  let y = read(to);
  const alike = (a, b) => a.dims.every((v, i) => v === b.dims[i]);
  // C and F are the coulomb and the farad, but in cal/(g C) they are degrees: read so only when it does not fit otherwise
  const inBrackets = /\([^()]*(?<![A-Za-z°])[CF](?![A-Za-z])[^()]*\)/;
  if (!alike(x, y) && (inBrackets.test(from) || inBrackets.test(to))) {
    const degrees = (t) => t.replace(/(?<![A-Za-z°])([CF])(?![A-Za-z])/g, '°$1');
    const [a2, b2] = [read(degrees(from)), read(degrees(to))];
    if (alike(a2, b2)) [x, y] = [a2, b2];
  }
  if (alike(x, y)) return { value, from, result: round((value * x.f) / y.f), to };
  if (x.dims.some(Boolean) && x.dims.every((v, i) => v === -y.dims[i])) { // l/100km and mpg, period and frequency
    if (value === 0) throw new Error('0 has no reciprocal');
    return { value, from, result: round(1 / (value * x.f * y.f)), to, note: `${from} and ${to} are each other's reciprocal` };
  }
  throw new Error(`${from} (${name(x.dims)}) and ${to} (${name(y.dims)}) do not measure the same thing`);
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
