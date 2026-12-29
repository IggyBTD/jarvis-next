// The ready-made scripts (scripts/user, listed in config/server/scripts.json): answers known from elsewhere, edge cases, and that each one
// runs through the real run_user_script, pinned, unasked in every mode, and is offered to the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { testConfig } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { makeRig } from '../rig.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { runProgram } from '../../agent/registry/common.js';
import { createAgent } from '../../agent/index.js';
import { generateTokens, loadTokens } from '../../server/core/auth.js';
import { createAuditLog } from '../../server/core/audit-log.js';
import { createGate } from '../../server/core/gate.js';
import { createBus } from '../../server/core/event-bus.js';
import { createToolRouter } from '../../server/core/tool-router.js';
import { createPolicy } from '../../server/core/policy.js';
import { askWhenTainted, taintOf } from '../../server/core/taint.js';
import { categoryScores } from '../../server/core/tool-select.js';
import { checkPins, pinned, text, DIR, MANIFEST } from '../../scripts/pin-scripts.js';

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const OURS = ['calc', 'solve', 'stats', 'probability', 'convert', 'dates', 'option_price', 'ib_points', 'dj_mix', 'number_base', 'count_text',
  'linear', 'matrix', 'uncertainty', 'complex', 'sequence', 'triangle', 'motion', 'logic', 'market', 'money', 'option_strategy', 'returns', 'grade_needed', 'free_time', 'random', 'list_tool', 'text_tool', 'subnet']; // he may list his own beside them
const t = testConfig();
test.after(() => t.cleanup());
const registry = createRegistry({ cfg: t.cfg, machineId: 'pc', os: 'win32', scriptsDir: DIR, runProgram: (spec) => runProgram({ ...spec, cwd: ROOT }) });
// through the agent's own action: schema, pin, environment, a real process
async function run(name, args) {
  const r = await registry.execute('run_user_script', { args: { name, args: JSON.stringify(args) } });
  if (!r.ok) return { refused: r.error };
  assert.equal(r.data.stderr, '', `${name} ${JSON.stringify(args)}`);
  assert.ok(r.data.stdout.length < 4000, 'longer than what the action passes on');
  const out = JSON.parse(r.data.stdout);
  assert.equal(r.data.exitCode, out.error ? 1 : 0);
  return out;
}
const near = (a, b, rel = 1e-9) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= rel * Math.max(1e-300, Math.abs(b)), `${a} is not ${b}`);
const calc = async (expr) => run('calc', { expr });
const solve = (equation, o = {}) => run('solve', { equation, ...o });

test('calc: exact numbers, the usual functions, and no guessing where a sum can mean two things', async () => {
  for (const [expr, value, exact] of [
    ['47*86', 4042], ['0.1+0.2', 0.3], ['15% of 80', 12], ['1/3+1/6', 0.5], ['22/7', 3.14285714286, '22/7'], ['-2^2', -4], ['2^-2', 0.25], ['2^3^2', 512], ['sqrt(196)', 14], ['17²', 289], ['9007199254740993+0', '9007199254740993'],
    ['20!', '2432902008176640000'], ['2^200', '1606938044258990275541962092341162602522202993782792835301376'], ['nCr(49,6)', 13983816], ['nPr(5,2)', 20], ['nCr(3,5)', 0], ['0!', 1], ['gcd(12,18); 5', null], ['round(2.675,2)', 2.68], ['mod(-7,3)', 2],
    ['sin(30 deg)', 0.5], ['cos(90°)', 0], ['sin(pi)', 0], ['tan(45 deg)', 1], ['log(8,2)', 3], ['log10(1000)', 3], ['ln(e)', 1], ['cbrt(-8)', -2], ['r=3; pi*r^2', 28.2743338823], ['g=10; g*2', 20], ['1e-400', '1e-400'], ['9999999999999.5', 10000000000000, '19999999999999/2'], ['-0*5', 0],
  ]) { const r = await calc(expr); assert.equal(r.error, undefined, expr); if (value !== null) { assert.equal(r.value, value, expr); assert.equal(r.exact, exact, expr); } else assert.deepEqual(r.results.map((x) => x.value), [6, 5]); }
  for (const [expr, why] of [
    ['1/0', /division by zero/], ['0^0', /no value/], ['tan(90 deg)', /no real value/], ['sqrt(-1)', /no real value/], ['(-8)^(1/3)', /cbrt/], ['log(100)', /ln\(x\), log10/], ['1/2pi', /two things/], ['100+10%', /two things/], ['7%3', /mod\(a, b\)/],
    ['1,234+1', /thousands/], ['x+1', /"x" has no value/], ['constructor', /no value/], ['__proto__', /no value/], ['process.exit(1)', /unexpected|no value/], ['3x=2', /solve/], ['2+', /ends too early/], ['(2', /missing "\)"/], ['100000!', /too large/], ['9^9^9', /too large/], ['1e99999', /out of range/], ['sin=3', /function/],
  ]) assert.match((await calc(expr)).error ?? 'none', why, expr);
});

test('calc: the physics constants agree with each other and with values measured apart (CODATA)', async () => {
  const v = async (e) => (await calc(e)).value;
  near(await v('mu0*eps0*c^2'), 1); near(await v('h/(2*pi)/hbar'), 1); near(await v('NA*kB/R'), 1, 1e-12); near(await v('1/(4*pi*eps0)/ke'), 1);
  near(await v('2*pi^5*kB^4/(15*h^3*c^2)/sigma'), 1); near(await v('h*c/(kB*4.965114231744276)/wien'), 1); near(await v('hbar^2/(ke*qe^2*me)/a0'), 1);
  near(await v('mp/u'), 1.0072764665789); near(await v('mn/u'), 1.00866491606); near(await v('mp/me'), 1836.152673426); near(await v('me*c^2/eV'), 510998.95069);
  const r = await calc('h*c/(500e-9)'); assert.deepEqual(Object.keys(r.constants), ['h', 'c']); // it says what it filled in
});

test('solve: roots of polynomials exactly, others by search; extrema, slope and integral', async () => {
  for (const [eq, roots] of [
    ['3(x - 4) + 2 = 5x - 18', [4]], ['x^2 = 2', [-1.41421356237, 1.41421356237]], ['x^2-6x+9=0', [3]], ['x^3-6x^2+11x-6', [1, 2, 3]], ['(x-1)^3=0', [1]], ['x^5-x-1=0', [1.16730397826]], ['0.1x^2 = 0.3x', [0, 3]], ['2^x=8', [3]], ['ln(x)=10', [22026.4657948]],
    ['cos(x)=x', [0.739085133215]], ['1000*1.05^t=5000', [32.9869337362]], ['a=2; a*n^2-8=0', [-2, 2]], ['1/x=0', []], ['x^2=-1', []], ['x=x+1', []], ['3x=1', [{ value: 0.333333333333, exact: '1/3' }]],
  ]) assert.deepEqual((await solve(eq)).roots, roots, eq);
  assert.deepEqual((await solve('x^2+2x+5=0')).complex, ['-1 + 2i', '-1 - 2i']);
  assert.match((await solve('x=x')).note, /every value/);
  assert.deepEqual((await solve('sin(x)=0.5', { from: 0, to: '2pi' })).roots, [0.523598775598, 2.61799387799]);
  assert.deepEqual((await solve('tan(x)=1', { from: 0, to: '2pi' })).roots, [0.785398163397, 3.92699081699]); // not the poles
  assert.deepEqual((await solve('x^2=4', { from: 0, to: 5 })).roots, [2]);
  const area = async (f, from, to) => (await solve(f, { find: 'integral', from, to })).value;
  assert.equal(await area('x^2', 0, 3), 9); assert.equal(await area('x^2', 3, 0), -9); assert.equal(await area('sin(x)', 0, 'pi'), 2); assert.equal(await area('1/x^2', 1, 'inf'), 1); near(await area('exp(-x^2)', '-inf', 'inf'), Math.sqrt(Math.PI)); assert.equal(await area('x^3', -1, 1), 0);
  for (const f of ['1/x^2', '1/x']) assert.match((await solve(f, { find: 'integral', from: 0, to: 1 })).error, /infinite|no value/);
  assert.equal((await solve('x^3', { find: 'derivative', at: 2 })).slope, 12); near((await solve('exp(x)', { find: 'derivative', at: 1 })).slope, Math.E, 1e-8);
  assert.match((await solve('abs(x)', { find: 'derivative', at: 0 })).error, /no slope/);
  assert.deepEqual((await solve('x^3-3x', { find: 'extrema', from: -2, to: 2 })).turning_points, [{ kind: 'maximum', at: -1, value: 2 }, { kind: 'minimum', at: 1, value: -2 }]);
  assert.deepEqual((await solve('tan(x)', { find: 'extrema', from: 0, to: 3 })).turning_points, []);
  for (const [eq, o, why] of [['3+4', {}, /no unknown/], ['a*x=b', {}, /no value/], ['x=1=2', {}, /more than one/], ['x^2', { find: 'integral' }, /needs from and to/], ['x', { from: 3, to: 1 }, /smaller/]]) assert.match((await solve(eq, o)).error, why, eq);
});

test('stats: a known set, both standard deviations, the regression line', async () => {
  const s = await run('stats', { data: [2, 4, 4, 4, 5, 5, 7, 9] });
  assert.deepEqual([s.mean, s.median, s.mode, s.sd_population, s.q1, s.q3], [5, 4.5, [4], 2, 4, 6]); near(s.sd_sample, Math.sqrt(32 / 7));
  assert.deepEqual([(await run('stats', { data: '1 2 3 4 5' })).q1, (await run('stats', { data: '1,5; 2,5' })).mean], [1.5, 2]); // decimal commas with semicolons
  assert.deepEqual(await run('stats', { data: '1,2,3', freq: '1,2,3' }).then((r) => [r.n, r.sum]), [6, 14]);
  // Anscombe's first set: y = 3.00 + 0.500x, r = 0.816
  const a = await run('stats', { data: '10,8,13,9,11,14,6,4,12,7,5', y: '8.04,6.95,7.58,8.81,8.33,9.96,7.24,4.26,10.84,4.82,5.68' });
  near(a.slope, 0.500090909, 1e-8); near(a.intercept, 3.000090909, 1e-8); near(a.r, 0.81642051634, 1e-9);
  assert.equal((await run('stats', { data: 5 })).sd_sample, null); assert.equal((await run('stats', { data: '1,2,3', y: '5,5,5' })).r, null);
  for (const [args, why] of [[{ data: '1,2,x' }, /item 3/], [{ data: '1,2', y: '1' }, /must match/], [{ data: '3,3', y: '1,2' }, /two different/], [{ data: ', ,' }, /at least one/]]) assert.match((await run('stats', args)).error, why);
});

test('probability: tables and exact fractions', async () => {
  const p = async (o) => run('probability', o);
  near((await p({ dist: 'normal', from: -1.96, to: 1.96 })).probability, 0.9500042097, 1e-9); near((await p({ dist: 'normal', mean: 100, sd: 15, from: 130 })).probability, 0.0227501319, 1e-8);
  near((await p({ dist: 'normal', from: 10 })).probability, 7.61985302e-24, 1e-8); near((await p({ dist: 'normal', area: 0.975 })).x, 1.959963985, 1e-9); near((await p({ dist: 'normal', area: 0.1, mean: 50, sd: 10 })).x, 50 - 12.81551566, 1e-9);
  const b = await p({ dist: 'binomial', n: 10, p: 0.5, x: 5 }); assert.deepEqual([b['P(X=x)'], b['P(X<=x)']], [252 / 1024, 638 / 1024]);
  assert.equal((await p({ dist: 'binomial', n: 10, p: 0.3, from: 11 })).probability, 0); assert.equal((await p({ dist: 'binomial', n: 4, p: 1, from: 4 })).probability, 1); assert.equal((await p({ dist: 'binomial', n: 3, p: 0, x: 0 }))['P(X=x)'], 1);
  near((await p({ dist: 'binomial', n: 100000, p: 0.5, to: 49999 })).probability, 0.5 - 0.0012615631 , 1e-7);
  near((await p({ dist: 'poisson', mean: 3, to: 2 })).probability, 8.5 * Math.exp(-3), 1e-9);
  for (const [o, why] of [[{ dist: 'normal', x: 3 }, /probability 0/], [{ dist: 'normal', sd: 0, to: 1 }, /larger than 0/], [{ dist: 'binomial', n: 2.5, p: 0.5, x: 1 }, /whole number/], [{ dist: 'binomial', n: 5, p: 50, x: 1 }, /0 to 1/], [{ dist: 'normal' }, /give from/], [{ dist: 'normal', area: 1 }, /between/]]) assert.match((await p(o)).error, why);
});

test('convert: defined factors, temperatures, combined units; what does not fit is refused', async () => {
  for (const [value, from, to, result] of [
    [100, 'C', 'F', 212], [-40, 'celsius', 'fahrenheit', -40], [0, 'K', 'C', -273.15], [1, 'mile', 'km', 1.609344], [1, 'inches', 'cm', 2.54], [90, 'km/h', 'm/s', 25], [1, 'kWh', 'MJ', 3.6], [1, 'lb', 'kg', 0.45359237], [1, 'GiB', 'MiB', 1024], [1, 'GB', 'MB', 1000], [1, 'mW', 'MW', 1e-9],
    [1, 'g/cm^3', 'kg/m3', 1000], [1, 'kg m s^-2', 'N', 1], [1, 'atm', 'Pa', 101325], [1, 'eV', 'J', 1.602176634e-19], [60, 'rpm', 'rad/s', 6.283185307], [1, 'J/(kg °C)', 'J/(kg K)', 1], [50, 'Hz', 'ms', 20], [1, 'acre', 'ha', 0.4046856422], [1, 'gallon', 'l', 3.785411784], [2, 'hours', 'min', 120], [1, 'nautical mile', 'm', 1852], [1, 'square metres', 'cm^2', 10000],
  ]) near((await run('convert', { value, from, to })).result, result);
  near((await run('convert', { value: 5, from: 'l/100km', to: 'mpg' })).result, 47.04291667, 1e-8);
  for (const [value, from, to, why] of [[1, 'kg', 'm', /same thing/], [60, 'rpm', 'Hz', /same thing/], [-300, 'C', 'F', /absolute zero/], [1, 'EUR', 'USD', /every day/], [1, 'J/kg K', 'J/(kg K)', /two things/], [1, 'constructor', 'm', /unknown unit/], ['1,5', 'm', 'cm', /point for decimals/], [1, 'm/(s', 'm', /missing/]]) assert.match((await run('convert', { value, from, to })).error ?? 'none', why, from);
});

test('dates: leap years, month ends, clock times, summer time', async () => {
  const d = (o) => run('dates', o);
  for (const [from, add, result, note] of [
    ['2024-02-28', '1 day', 'Thursday 2024-02-29'], ['1900-02-28', '1 day', 'Thursday 1900-03-01'], ['2000-02-28', '1 day', 'Tuesday 2000-02-29'], ['2024-01-31', '1 month', 'Thursday 2024-02-29', /shorter/], ['2024-02-29', '1 year', 'Friday 2025-02-28', /shorter/], ['2026-12-28', '10 weekdays', 'Monday 2027-01-11'], ['2027-01-14', '-1 day', 'Wednesday 2027-01-13'],
    ['20:47', '2h16m', '23:03'], ['14:35', '-40 min -15 min -25 min -20 min', '12:55'], ['13:20', '1 hour and 50 minutes', '15:10'], ['23:30', '45min', '00:15', /next day/], ['01:00', '-2h', '23:00', /day before/], ['2026-12-31 23:30', '1h', 'Friday 2027-01-01 00:30'],
  ]) { const r = await d({ from, add }); assert.equal(r.result, result, `${from} ${add} ${r.error}`); if (note) assert.match(r.note, note); }
  const b = await d({ from: '2026-12-28', to: '2027-01-14' }); assert.deepEqual([b.calendar_days, b.weeks, b.weekdays], [17, '2 weeks 3 days', 13]);
  assert.equal((await d({ from: '2027-01-14', to: '2026-12-28' })).calendar_days, -17); assert.equal((await d({ from: '1970-01-01', to: '2000-01-01' })).calendar_days, 10957); assert.equal((await d({ from: '1970-01-01', to: '2000-01-01' })).months, '30 years 0 months 0 days');
  assert.equal((await d({ from: '23:00', to: '01:30' })).duration, '2 hours 30 minutes');
  assert.deepEqual(await d({ from: '2021-01-03' }).then((r) => [r.weekday, r.iso_week]), ['Sunday', 53]); assert.equal((await d({ from: '2024-12-31' })).day_of_year, 366);
  // Europe and the United States change their clocks on different days: 6 hours apart, 5 for two weeks in March
  assert.equal((await d({ from: '2026-12-24 12:53', zone: 'Madrid', to_zone: 'New York' })).result, 'Thursday 2026-12-24 06:53'); assert.equal((await d({ from: '2026-03-15 12:00', zone: 'Europe/Madrid', to_zone: 'America/New_York' })).hours_ahead, -5);
  assert.equal((await d({ from: '2026-07-01 12:00', zone: 'UTC', to_zone: 'Kathmandu' })).result, 'Wednesday 2026-07-01 17:45'); assert.match((await d({ from: '2026-10-25 02:30', zone: 'Madrid', to_zone: 'UTC' })).note, /twice/);
  const day = await d({ add: '0 days' }); assert.match(day.from, /^[A-Z][a-z]+day \d{4}-\d\d-\d\d$/); // without from it is today, and it says so
  for (const [o, why] of [[{ from: '2023-02-29' }, /there is no/], [{ from: '14/01/2027' }, /YYYY-MM-DD/], [{ from: '2026-01-01', add: '5 parsecs' }, /cannot read/], [{ from: '2026-01-01', add: '1.5 months' }, /whole number/], [{ from: '12:00', add: '1 day' }, /only a time/], [{ from: '25:00', add: '1h' }, /24 hour/], [{ from: '2026-03-29 02:30', zone: 'Madrid', to_zone: 'UTC' }, /does not exist/], [{ from: '2026-01-01 10:00', to_zone: 'Atlantis' }, /unknown time zone/], [{ from: '2026-01-01', to: '2026-01-02', add: '1 day' }, /one of/], [{ from: '9999-12-30', add: '9 days' }, /too far/]]) assert.match((await d(o)).error ?? 'none', why, JSON.stringify(o));
});

test('option_price: textbook values, put-call parity, the Greeks as slopes of the price, implied volatility', async () => {
  const o = (x) => run('option_price', { spot: 100, strike: 100, years: 1, rate_percent: 5, vol_percent: 20, ...x });
  const base = await o({}); near(base.call.price, 10.450584, 1e-6); near(base.put.price, 5.573526, 1e-6); near(base.call.delta, 0.6368307, 1e-6); near(base.call.gamma, 0.0187620, 1e-5); near(base.call.vega, 0.3752403, 1e-6); near(base.call.theta, -6.4140275 / 365, 1e-6); near(base.call.rho, 0.5323248, 1e-6);
  const hull = await o({ spot: 42, strike: 40, years: 0.5, rate_percent: 10 }); near(hull.call.price, 4.76, 1e-3); near(hull.put.price, 0.81, 2e-3); // Hull, Options, Futures and Other Derivatives
  for (const x of [{ strike: 80, yield_percent: 3 }, { strike: 130, years: 0.1 }, { vol_percent: 90, rate_percent: 0 }, { rate_percent: -1, days: 45, years: undefined }]) { // C - P = S e^-qT - K e^-rT
    const r = await o(x), T = x.days ? x.days / 365 : x.years ?? 1, right = 100 * Math.exp((-(x.yield_percent ?? 0) / 100) * T) - (x.strike ?? 100) * Math.exp((-(x.rate_percent ?? 5) / 100) * T);
    assert.ok(Math.abs(r.call.price - r.put.price - right) < 2e-5, JSON.stringify(x));
  }
  const [up, down] = [await o({ spot: 100.01 }), await o({ spot: 99.99 })]; near((up.call.price - down.call.price) / 0.02, base.call.delta, 1e-4); near((await o({ vol_percent: 20.5 })).put.price - (await o({ vol_percent: 19.5 })).put.price, base.put.vega, 1e-4);
  const iv = await run('option_price', { type: 'put', spot: 100, strike: 110, days: 90, rate_percent: 3, market_price: (await run('option_price', { type: 'put', spot: 100, strike: 110, days: 90, rate_percent: 3, vol_percent: 35 })).put.price }); near(iv.implied_vol_percent, 35, 1e-5);
  assert.deepEqual((await o({ years: 0, strike: 90 })).call, { price: 10 });
  for (const [x, why] of [[{ vol_percent: 0.2 }, /in percent/], [{ days: 30 }, /one of them/], [{ spot: 0 }, /more than 0/], [{ vol_percent: undefined }, /vol_percent is needed/], [{ vol_percent: undefined, market_price: 1, type: 'call' }, /no volatility/], [{ vol_percent: undefined, market_price: 10 }, /call or put/]]) assert.match((await o(x)).error, why);
});

test('ib_points: the core matrix and each condition of the award', async () => {
  const ib = (hl, sl, tok, ee) => run('ib_points', { hl, sl, tok, ee });
  assert.equal((await ib([7, 7, 7], [7, 7, 7], 'A', 'A')).total, 45); assert.deepEqual(await ib('6,6,7', '5,6,6', 'B', 'A').then((r) => [r.subjects, r.core_points, r.total, r.diploma]), [36, 3, 39, true]);
  const got = {}; for (const ee of 'ABCD') for (const tok of 'ABCD') got[ee + tok] = (await ib('6,6,7', '5,6,6', tok, ee)).core_points;
  assert.deepEqual(Object.values(got), [3, 3, 2, 2, 3, 2, 2, 1, 2, 2, 1, 0, 2, 1, 0, 0]);
  for (const [args, why] of [[['6,6,7', '5,6,6', 'E', 'A'], /E in TOK/], [['4,4,3', '5,5,5', 'B', 'B'], /HL 11/], [['6,6,6', '3,3,2', 'C', 'C'], /SL 8/], [['7,7,7', '1,7,7', 'A', 'A'], /grade 1/], [['7,7,3', '3,3,3', 'A', 'A'], /three grades of 3/], [['7,7,2', '2,2,7', 'A', 'A'], /two grades 2/], [['4,4,4', '3,4,4', 'D', 'D'], null]]) {
    const r = await ib(...args); if (why) { assert.equal(r.diploma, false); assert.match(r.not_met.join(), why); } else assert.deepEqual([r.total, r.diploma], [23, false]);
  }
  const open = await ib('6,6,7', '5,6,6'); assert.deepEqual([open.total, open.total_range], [null, [36, 39]]);
  assert.equal((await ib('6,6,7,4', '3,2', 'B', 'B')).hl_points, 19); // four HL: the best three
  assert.match((await ib('6,6', '5,6,6', 'B', 'B')).error, /6 subjects/); assert.match((await ib('6,6,8', '5,6,6', 'B', 'B')).error, /1 to 7/);
});

test('dj_mix: the whole Camelot wheel, enharmonic names, half and double time', async () => {
  const wheel = { '1A': 'Abm', '2A': 'Ebm', '3A': 'Bbm', '4A': 'Fm', '5A': 'Cm', '6A': 'Gm', '7A': 'Dm', '8A': 'Am', '9A': 'Em', '10A': 'Bm', '11A': 'F#m', '12A': 'Dbm', '1B': 'B', '2B': 'F#', '3B': 'Db', '4B': 'Ab', '5B': 'Eb', '6B': 'Bb', '7B': 'F', '8B': 'C', '9B': 'G', '10B': 'D', '11B': 'A', '12B': 'E' };
  for (const [code, key] of Object.entries(wheel)) assert.equal((await run('dj_mix', { key })).key.split(' ')[0], code, key);
  for (const [key, code] of [['Gb minor', '11A'], ['C# major', '3B'], ['a min', '8A'], ['1m', '8A'], ['1d', '8B'], ['D♭', '3B'], ['08a', '8A']]) assert.equal((await run('dj_mix', { key })).key.split(' ')[0], code, key);
  const near8 = (await run('dj_mix', { key: '8A' })).mixes_with; assert.deepEqual([near8.relative, near8.one_up, near8.one_down], ['8B C', '9A Em', '7A Dm']);
  const two = await run('dj_mix', { key: '8A', key2: '9A', bpm: 122, bpm2: 124 }); assert.deepEqual([two.compatible, two.tempo_change_of_track_2], [true, '-1.61%']);
  assert.equal((await run('dj_mix', { bpm: 140, bpm2: 70 })).tempo_change_of_track_2, '0%');
  const bad = await run('dj_mix', { key: 'Am', key2: 'F#m' }); assert.deepEqual([bad.compatible, bad.shift_track_2_semitones], [false, -2]); // to Em, next to Am
  for (const [o, why] of [[{ key: 'H' }, /not a key/], [{ key: '13A' }, /not a key/], [{ bpm: 120 }, /give both|give key/], [{ bpm: 120, bpm2: 5 }, /20 to 400/], [{}, /give key/]]) assert.match((await run('dj_mix', o)).error, why);
});

test('number_base and count_text', async () => {
  const n = (o) => run('number_base', o);
  assert.deepEqual(await n({ value: 255 }).then((r) => [r.binary, r.octal, r.hex]), ['11111111', '377', 'FF']); assert.equal((await n({ value: 'FF', from: 'hex', to: 'binary' })).base_2, '11111111'); assert.equal((await n({ value: '0x1F' })).decimal, '31');
  assert.equal((await n({ value: -5, bits: 8 }))['8_bits'].pattern, '11111011'); assert.equal((await n({ value: '1111 1011', from: 2, bits: 8 }))['8_bits'].signed_twos_complement, '-5'); assert.equal((await n({ value: -128, bits: 8 }))['8_bits'].hex, '80'); assert.equal((await n({ value: 'ffffffffffffffffffff', from: 16 })).decimal, String(2n ** 80n - 1n));
  for (const [o, why] of [[{ value: 129, bits: 7 }, /does not fit/], [{ value: -129, bits: 8 }, /does not fit/], [{ value: '12', from: 2 }, /not a digit/], [{ value: '1.5' }, /whole/], [{ value: 5, to: 40 }, /2 to 36/]]) assert.match((await n(o)).error, why);
  const c = (o) => run('count_text', o);
  assert.equal((await c({ text: 'nevertheless everywhere', find: 'e' })).times, 8);
  assert.deepEqual(await c({ text: "Don't stop. It is a well-known - café 👨‍👩‍👧 thing!", find: 'IS' }).then((r) => [r.words, r.sentences, r.times]), [8, 2, 1]);
  assert.deepEqual(await c({ text: 'the other the', find: 'the' }).then((r) => [r.times, r.times_as_whole_word]), [3, 2]); assert.equal((await c({ text: 'a.b axb a-b', find: 'a-b' })).times, 1); assert.equal((await c({ text: 'a.b axb', find: 'a.b' })).times_as_whole_word, 1);
});

test('linear and matrix: exact answers, and the cases without one', async () => {
  const lin = (equations) => run('linear', { equations });
  assert.deepEqual(await lin('2x+3y=5; x-y=1').then((r) => [r.solutions, r.x, r.y]), ['one', 1.6, 0.6]);
  assert.deepEqual(await lin('x+y+z=6; 2y+5z=-4; 2x+5y-z=27').then((r) => [r.x, r.y, r.z]), [5, 3, -2]);
  assert.match((await lin('x+y=1; 2x+2y=2')).solutions, /infinitely many/); assert.match((await lin('x+y=1; x+y=2')).solutions, /none/); assert.ok((await lin('x^2=4; x+y=1')).error);
  const m = (o) => run('matrix', o);
  assert.deepEqual(await m({ a: '2 0; 0 3' }).then((r) => [r.determinant, r.rank, r.eigenvalues]), [6, 2, [2, 3]]);
  assert.deepEqual((await m({ a: '1 2; 3 4', b: '5 6; 7 8', do: 'multiply' })).result, [[19, 22], [43, 50]]); assert.deepEqual((await m({ a: '4 7; 2 6', do: 'inverse' })).result, [[0.6, -0.7], [-0.2, 0.4]]);
  assert.deepEqual((await m({ a: '1 2 3', b: '4 5 6', do: 'cross' })).result, [-3, 6, -3]); assert.match((await m({ a: '1 2; 2 4', do: 'inverse' })).note, /no inverse/); assert.ok((await m({ a: '1 2; 3 4', b: '1 2 3', do: 'multiply' })).error);
});

test('solve: a formula for the slope, checked against numbers, and exact sums', async () => {
  for (const [f, x] of [['x^2*sin(3x)', 0.7], ['ln(x)/x', 2.3], ['e^(2x)/(x+1)', 0.4], ['sqrt(x^2+1)', 1.7], ['(x^2+1)^3/(2x)', 1.3], ['tan(x)', 0.5]]) {
    const { formula } = await solve(f, { find: 'derivative' }), at = (await solve(f, { find: 'derivative', at: x })).slope;
    near((await calc(`x=${x}; ${formula}`)).value, at, 1e-6);
  }
  assert.equal((await solve('k^2', { find: 'sum', from: 1, to: 100 })).value, 338350); assert.equal((await solve('2k+1', { find: 'sum', from: 0, to: 9 })).value, 100);
});

test('uncertainty: the school rule, and in quadrature', async () => {
  const r = await run('uncertainty', { measured: 'a = 10.0 +- 0.1; b = 5.0 +- 0.1; a*b' }); // 1 % and 2 %
  near(r.value, 50); near(r.percent, 3, 0.02); near(r.in_quadrature, 50 * Math.hypot(0.01, 0.02), 1e-3); assert.equal(r.biggest_share, 'b');
  const s = await run('uncertainty', { measured: 'a = 3.0 +- 0.1; b = 2.0 +- 0.2; a - b' }); near(s.uncertainty, 0.3, 1e-6); assert.ok((await run('uncertainty', { measured: 'a = 3; b' })).error);
});

test('complex: arithmetic, polar form and roots', async () => {
  const z = (s, o = {}) => run('complex', { z: s, ...o });
  assert.deepEqual(await z('(1+2i)/(3-i)').then((r) => [r.value, r.conjugate]), ['0.1 + 0.7i', '0.1 - 0.7i']); assert.equal((await z('i^2')).value, '-1'); assert.equal((await z('(1+i)^8')).value, '16'); assert.equal((await z('e^(i*pi)')).value, '-1'); assert.equal((await z('2cis(90)')).value, '2i'); assert.equal((await z('3+4i')).modulus, 5); assert.equal((await z('-1-i')).argument_degrees, -135); assert.equal((await z('0')).argument_degrees, null);
  assert.deepEqual((await z('-8', { roots: 3 })).roots.map((r) => r.value), ['1 - 1.732050808i', '1 + 1.732050808i', '-2']);
  for (const [s, why] of [['1/0', /zero/], ['2+', /ends/], ['x+1', /unexpected/], ['1)', /unexpected/]]) assert.match((await z(s)).error, why);
});

test('sequence: both kinds, the n-th term, sums, infinity, and what is neither', async () => {
  const s = (o) => run('sequence', o);
  assert.deepEqual(await s({ terms: '2,5,8', n: 20, find: 50 }).then((r) => [r.kind, r.term, r.sum, r.position]), ['arithmetic', 59, 610, 17]); assert.deepEqual(await s({ first: 8, ratio: 0.5, n: 4 }).then((r) => [r.term, r.sum, r.sum_to_infinity]), [1, 15, 16]);
  assert.equal((await s({ terms: [3, -6, 12], n: 6 })).sum, -63); assert.equal((await s({ terms: '1,2,4' })).sum_to_infinity, 'does not converge'); assert.equal((await s({ terms: '1/3,1/9,1/27' })).sum_to_infinity, 0.5); assert.equal((await s({ terms: '2,5,8', find: 51 })).position, 'not a term of it');
  assert.equal((await s({ terms: '1,4,9,16' })).next, 25); assert.match((await s({ terms: '1,2' })).error, /three terms/);
});

test('triangle: every way to give three parts, none and two answers', async () => {
  const t3 = (o) => run('triangle', o);
  assert.deepEqual(await t3({ a: 3, b: 4, c: 5 }).then((r) => [r.angle_c, r.area, r.right_angled]), [90, 6, true]); assert.equal((await t3({ a: 3, b: 4, angle_c: 90 })).c, 5); near((await t3({ a: 10, angle_a: 30, angle_b: 90 })).b, 20);
  const both = await t3({ a: 7, b: 10, angle_a: 40 }); assert.equal(both.triangles.length, 2); for (const x of both.triangles) near(x.c ** 2, 49 + 100 - 140 * Math.cos((x.angle_c * Math.PI) / 180), 1e-8);
  assert.equal((await t3({ a: 12, b: 10, angle_a: 40 })).triangles, undefined); assert.equal((await t3({ a: 5, b: 10, angle_a: 30 })).angle_b, 90);
  for (const [o, why] of [[{ a: 1, b: 2, c: 5 }, /no such/], [{ a: 2, b: 10, angle_a: 40 }, /no such/], [{ angle_a: 60, angle_b: 60, angle_c: 60 }, /size/], [{ a: 1, b: 2 }, /three parts/], [{ a: 1, angle_a: 100, angle_b: 90 }, /no such/]]) assert.match((await t3(o)).error, why);
});

test('motion: every three of the five agree with each other, both times, and throws', async () => {
  const all = { u: 3, a: 2, t: 4, v: 11, s: 28 }, keys = Object.keys(all);
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) for (let k = j + 1; k < 5; k++) { const r = await run('motion', Object.fromEntries([i, j, k].map((n) => [keys[n], all[keys[n]]]))), list = r.answers ?? [r]; assert.ok(list.some((x) => keys.every((n) => Math.abs(x[n] - all[n]) < 1e-6)), JSON.stringify(r)); for (const x of list) { near(x.v, x.u + x.a * x.t, 1e-6); } }
  assert.equal((await run('motion', { s: 15, u: 20, a: -9.81 })).answers.length, 2); assert.match((await run('motion', { u: 0, v: 0, a: 1 })).error ?? '', /^$/); assert.match((await run('motion', { s: 100, u: 1, a: -9.81 })).error, /no motion/); assert.match((await run('motion', { u: 1 })).error, /three/);
  const p = await run('motion', { speed: 20, angle: 45 }); near(p.range, 400 / 9.81, 1e-9); near(p.highest_point, 200 / (2 * 9.81), 1e-9); const d = await run('motion', { speed: 5, height: 19.62 }); near(d.time, 2, 1e-9); near(d.range, 10, 1e-9);
});

test('logic: tables, the shortest form, equivalence', async () => {
  const l = (expr, o = {}) => run('logic', { expr, ...o });
  assert.equal((await l('(A and not B) or (A and B) or C')).simplest, 'A or C'); assert.equal((await l('A and not A')).simplest, '0'); assert.equal((await l('A or not A')).simplest, '1'); assert.equal((await l('A xor B')).simplest, '(A and not B) or (not A and B)'); assert.deepEqual((await l('A nand B')).table, ['A B result', '0 0 1', '0 1 1', '1 0 1', '1 1 0']);
  assert.equal((await l('not (A and B)', { same_as: "A' + B'" })).equivalent, true); assert.deepEqual((await l('A or B', { same_as: 'A and B' })).differs_when, { A: 0, B: 1 }); assert.equal((await l('A -> B', { same_as: 'not A or B' })).equivalent, true); assert.equal((await l('A or B and C', { same_as: 'A or (B and C)' })).equivalent, true);
  for (const s of ['(A and B and C) or (A and B and not C) or (not A and D)', 'A xor B xor C', '(A or B) and (C or D) and E']) assert.equal((await l(s, { same_as: (await l(s)).simplest })).equivalent, true, s);
  for (const [s, why] of [['A B', /operator/], ['A and', /ends/], ['(A', /missing/], ['a and b and c and d and e and f', /at most 5/]]) assert.match((await l(s)).error, why);
});

test('market: textbook lines, tax, subsidy, price limits, elasticity', async () => {
  const m = (o) => run('market', { demand: '100-2P', supply: '20+2P', ...o });
  assert.deepEqual(await m({}).then((r) => [r.price, r.quantity, r.consumer_surplus]), [20, 60, 900]); assert.deepEqual((await m({ tax: 10 })).with_tax, { buyers_pay: 25, sellers_keep: 15, quantity: 50, tax_revenue: 500, buyers_bear_percent: 50, welfare_loss: 50 });
  assert.deepEqual(await m({ subsidy: 10 }).then(({ with_subsidy: s }) => [s.buyers_pay, s.sellers_get, s.quantity, s.cost_to_government]), [15, 25, 70, 700]); assert.equal((await m({ max_price: 10 })).with_max_price.shortage, 40); assert.match((await m({ max_price: 30 })).with_max_price.note, /no effect/); assert.equal((await m({ min_price: 30 })).with_min_price.surplus, 40);
  assert.deepEqual(await m({ demand: 'P = 50 - 0.5Q', supply: 'Qs = 3P - 60' }).then((r) => [r.price, r.quantity, r.producer_surplus]), [32, 36, 216]);
  assert.equal((await run('market', { p1: 10, p2: 12, q1: 100, q2: 70 })).elasticity, -1.5); assert.match((await m({ demand: '100+2P' })).error, /fall/); assert.match((await m({ demand: 'P^2' })).error, /straight line|read/); assert.match((await m({ tax: 1, subsidy: 1 })).error, /at a time/);
});

test('money: compound growth, deposits, loans, investments', async () => {
  const m = (o) => run('money', o);
  assert.equal((await m({ amount: 1000, rate_percent: 5, years: 10 })).end_value, 1628.89); assert.equal((await m({ deposit: 100, rate_percent: 6, years: 10 })).end_value, 16387.93); assert.equal((await m({ amount: 1000, rate_percent: 0, years: 3, deposit: 10 })).end_value, 1360);
  near((await m({ amount: 1000, target: 2000, rate_percent: 7 })).years_needed, Math.log(2) / Math.log(1.07), 1e-6); near((await m({ amount: 1000, target: 2000, years: 10 })).rate_needed_percent, 7.177346, 1e-6);
  assert.deepEqual(await m({ do: 'loan', amount: 200000, rate_percent: 3, years: 30 }).then((r) => [r.payment, r.payments]), [843.21, 360]); assert.match((await m({ do: 'loan', amount: 1000, rate_percent: 12, payment: 5 })).error, /interest/);
  const i = await m({ flows: [-1000, 300, 400, 500], rate_percent: 8 }); assert.equal(i.net_present_value, 17.63); assert.equal((await m({ flows: '-1000,300,400,500', rate_percent: i.irr_percent })).net_present_value, 0); assert.equal(i.payback_years, 2.6); assert.equal((await m({ flows: '-100,300,-200' })).irr_percent, null);
});

test('option_strategy and returns: known profits, and a rule that never sees the next price', async () => {
  const o = (legs, x = {}) => run('option_strategy', { legs, ...x });
  assert.deepEqual(await o('buy call 100 @ 3; sell call 110 @ 1').then((r) => [r.paid, r.max_profit, r.max_loss, r.break_even]), [2, 8, 2, [102]]); assert.deepEqual(await o('sell call 100 @ 5; sell put 100 @ 4', { size: 100 }).then((r) => [r.received, r.max_profit, r.max_loss, r.break_even]), [900, 900, 'unlimited', [91, 109]]);
  assert.deepEqual(await o('buy put 90 @ 1; sell put 95 @ 2.5; sell call 105 @ 2.5; buy call 110 @ 1').then((r) => [r.max_profit, r.max_loss, r.break_even]), [3, 2, [92, 108]]); assert.equal((await o('buy call 100 @ 3')).max_profit, 'unlimited'); assert.match((await o('buy call @ 3')).error, /strike/); assert.match((await o('call 100')).error, /write each/);
  const r = await run('returns', { prices: '100,110,99,108.9' }); assert.deepEqual([r.total_return_percent, r.deepest_fall_percent, r.fall_from_to], [8.9, -10, [2, 3]]); near(r.yearly_volatility_percent, Math.sqrt(4 / 300) * Math.sqrt(252) * 100, 1e-6);
  // one jump: the rule can only buy after it, so it must not earn it
  const jump = await run('returns', { prices: '10,10,10,10,20,20,20,20', averages: '1,2' }); assert.equal(jump.rule.total_return_percent, 0); assert.equal(jump.rule.just_holding_percent, 100); assert.match((await run('returns', { prices: '1,2,3', averages: '2,9' })).error, /averages/);
});

test('grade_needed and free_time', async () => {
  const g = (o) => run('grade_needed', o); assert.deepEqual(await g({ done: '80 @ 40; 13/20 @ 20', target: 70 }).then((r) => [r.average_so_far, r.needed_in_the_rest]), [75, 62.5]); assert.match((await g({ done: '40 @ 80', target: 90 })).note, /not possible/); assert.match((await g({ done: '80' })).error, /weight/);
  const f = (o) => run('free_time', { day_end: '18:00', ...o });
  assert.deepEqual((await f({ busy: '2026-12-29 09:00-10:30; 12:00-13:00 lunch; 2026-12-30 all day' })).days, [{ day: 'Tue 2026-12-29', free: ['08:00-09:00', '10:30-12:00', '13:00-18:00'] }, { day: 'Wed 2026-12-30', free: 'nothing' }]);
  assert.deepEqual(await f({ busy: '2026-12-29 09:00-12:00; 2026-12-29 10:00-11:00' }).then((r) => [r.days[0].free, /overlap/.test(r.note)]), [['08:00-09:00', '12:00-18:00'], true]); assert.deepEqual((await f({ busy: '2026-12-29 22:00-09:00', to: '2026-12-30' })).days[1].free, ['09:00-18:00']); assert.equal((await f({ from: '2026-12-29' })).free_hours, 10);
  assert.match((await f({ busy: '2026-12-29T09:00:00Z/2026-12-29T10:00:00Z' })).error, /zone/); assert.match((await f({ busy: '09:00-10:00' })).error, /its day/);
});

test('random, list_tool, text_tool and subnet', async () => {
  const d = await run('random', { dice: '3d6' }); assert.ok(d.rolls.length === 3 && d.rolls.every((x) => x >= 1 && x <= 6) && d.total === d.rolls.reduce((a, b) => a + b)); assert.deepEqual((await run('random', { list: 'a,b,c' })).order.sort(), ['a', 'b', 'c']); assert.equal(new Set((await run('random', { from: 1, to: 49, count: 49, unique: true })).numbers).size, 49);
  const l = (o) => run('list_tool', o); assert.deepEqual((await l({ a: '10,9,1.5' })).result, ['1.5', '9', '10']); assert.deepEqual((await l({ a: 'pear, Apple, apple', do: 'unique' })).result, ['pear', 'Apple']); assert.deepEqual(await l({ a: 'a,b,c', b: 'b,d', do: 'compare' }).then((r) => [r.in_both, r.only_in_a, r.only_in_b]), [['b'], ['a', 'c'], ['d']]); assert.deepEqual((await l({ a: ['x', 'y', 'x'], do: 'count' })).result[0], { item: 'x', times: 2 });
  const x = (o) => run('text_tool', o); assert.equal((await x({ do: 'from_base64', text: 'w7E=' })).result, 'ñ'); assert.equal((await x({ do: 'to_url', text: 'a b&ñ' })).result, 'a%20b%26%C3%B1'); assert.equal((await x({ do: 'json', text: '{"a":[1,2]}' })).valid, true); assert.match((await x({ do: 'json', text: '{"a":1,}' })).problem, /line 1, column 8/); assert.equal((await x({ do: 'snake', text: 'Mi Año Nuevo' })).result, 'mi_ano_nuevo');
  assert.deepEqual((await x({ do: 'diff', text: 'a\nb\nc', with: 'a\nx\nc' })).changes, ['- 2: b', '+ 2: x']); assert.deepEqual((await x({ do: 'regex', find: '(\\d+)-(\\d+)', text: 'x 1-2 y' })).matches[0].groups, ['1', '2']); assert.equal((await x({ do: 'replace', find: 'a', with: '', text: 'banana' })).result, 'bnn'); assert.deepEqual((await x({ do: 'extract', find: 'emails', text: 'Ana <ana@x.es>, b@y.co.uk.' })).found, ['ana@x.es', 'b@y.co.uk']);
  const n = await run('subnet', { address: '192.168.1.10/26', contains: '192.168.1.64' }); assert.deepEqual([n.network, n.broadcast, n.hosts, n.contains, n.private], ['192.168.1.0/26', '192.168.1.63', 62, false, true]); assert.equal((await run('subnet', { address: '10.0.0.1', mask: '255.255.240.0' })).network, '10.0.0.0/20'); assert.match((await run('subnet', { address: '10.0.0.1', mask: '255.0.255.0' })).error, /not a mask/);
});

test('a wrong argument is answered with what the script takes, and a cut answer says so', async () => {
  assert.match((await run('matrix', { a: '1 2', do: 'flip' })).refused, /matrix takes a; b\?; do\? \(about, multiply/);
  const r = await registry.execute('run_user_script', { args: { name: 'text_tool', args: JSON.stringify({ do: 'to_url', text: 'ñ'.repeat(2000) }) } }); assert.match(r.data.cut, /first 4000 of/);
});

test('every listed script is pinned as it is, on both computers alike, and computes only', () => {
  for (const r of checkPins(manifest)) assert.ok(r.ok && !r.problem, `${r.file}: ${r.problem} (read it, then node scripts/pin-scripts.js --pin)`);
  assert.deepEqual(JSON.parse(text(manifest)), manifest);
  const of = (os) => manifest.scripts.filter((s) => s.platform === os && OURS.includes(s.name)).map(({ platform: _, ...s }) => s);
  assert.deepEqual(of('win32').map((s) => s.name), OURS); assert.deepEqual(of('win32'), of('darwin')); // scriptTier looks a script up by its name alone
  assert.match(fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf8'), /^scripts\/user\/\* -text$/m);
  assert.deepEqual(manifest.scripts.filter((s) => s.computes && s.tier !== 'T0'), [], 'computes goes with T0, which the look at the code below covers');
  // T0 runs without a question in every mode, so a T0 script may reach nothing: its arguments, the clock and standard output
  for (const s of manifest.scripts.filter((x) => x.tier === 'T0')) {
    const code = fs.readFileSync(path.join(DIR, s.file), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    if (OURS.includes(s.name)) assert.equal(s.computes, true, s.name);
    assert.doesNotMatch(code, /\bimport\b|\brequire\b|\beval\b|\bFunction\s*\(|\bfetch\b|\bWebSocket\b|\bXMLHttpRequest\b|getBuiltinModule|\bbinding\b|\bglobalThis\b|\bconstructor\b|\bWebAssembly\b|\bWorker\b/, s.file);
    assert.deepEqual([...new Set([...code.matchAll(/\bprocess\b(\.\w+)?/g)].map((m) => m[1]))].filter((p) => !['.env', '.exitCode'].includes(p)), [], s.file);
    assert.ok([...code.matchAll(/process\.env(.{0,14})/g)].every((m) => m[1].startsWith('[`JARVIS_ARG_')), s.file);
  }
});

test('pins: a changed file does not run, and only a person at a terminal can pin it', async () => {
  const other = pinned(manifest, 'stats.js', 'a'.repeat(64)); assert.deepEqual(checkPins(other).filter((r) => !r.ok).map((r) => r.file), ['stats.js']);
  const c = testConfig((f) => { f['scripts.json'] = other; });
  try { const r = await createRegistry({ cfg: c.cfg, machineId: 'pc', os: 'win32', scriptsDir: DIR }).execute('run_user_script', { args: { name: 'stats', args: '{"data":"1"}' } }); assert.match(r.error, /changed since it was pinned/); } finally { c.cleanup(); }
  const before = fs.readFileSync(MANIFEST); assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pin-scripts.js'), '--pin'], { input: 'stats.js\n' }).status, 0); assert.deepEqual(fs.readFileSync(MANIFEST), before);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const d of ['server', 'agent', 'shared']) for (const f of walk(path.join(ROOT, d)).filter((x) => /\.m?js$/.test(x))) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /pin-scripts/, f);
});

test('bad arguments are refused before anything runs', async () => {
  assert.match((await run('calc', { formula: '1' })).refused, /unknown property|missing required/); assert.match((await run('solve', { equation: 'x', find: 'limit' })).refused, /one of/); assert.match((await run('nope', {})).refused, /no script/);
});

test('the model is told of each script in a short text that never changes, and no approval is asked for in a clean chat', async () => {
  const r = await makeRig();
  try {
    const of = (target, text, kept = {}) => r.router.toolDefs(target, { text, kept, turn: 1 }).tools.find((x) => x.function.name === 'run_user_script')?.function.description;
    const said = of('pc', 'hello');
    for (const s of manifest.scripts.filter((x) => x.platform === 'win32' && OURS.includes(x.name))) { assert.ok(said.includes(`\n${s.name}(`), s.name); assert.ok(s.description.length <= 200, s.name); }
    assert.ok(said.includes('stats(data, y?, freq?)'));
    assert.ok(said.length < 4600, `${said.length} characters stand before every chat`);
    assert.equal(of('pc', 'convert 5 miles to km, check my mail'), said); assert.equal(of('mac', 'hello'), said);
    for (const name of OURS) assert.equal(r.router.tierOf('run_user_script', { name }), 'T0');
    assert.equal(r.router.tierOf('run_user_script', { name: 'something_else' }), 'T3');
  } finally { await r.close(); }
  for (const mode of ['auto', 'manual', 'plan', 'accept-edits', 'bypass']) {
    const p = createPolicy(t.cfg.policy, { getMode: () => mode });
    assert.equal(p.decide({ name: 'run_user_script', tier: 'T0' }).mode, 'auto', mode);
    // Any other script: its answer counts as outside content, and in a chat that has read some it asks (docs/decisions.md S-45).
    assert.equal(taintOf('run_user_script', { ok: true, data: { computed: true } }), 'run_user_script result');
    assert.equal(p.decide({ name: 'run_user_script', tier: 'T0', taintAsk: askWhenTainted('run_user_script', { name: 'calc', args: '{"expr":"1+1"}' }) }).mode, 'ask', mode);
  }
});

test('the whole way: router, policy, audit, a real agent over HTTP, the script and back, with nobody there to approve', async () => {
  const c = testConfig(); let agent;
  try {
    generateTokens(c.cfg);
    agent = createAgent({ cfg: c.cfg, machineId: 'pc', registry, tokens: loadTokens(c.cfg) });
    c.cfg.machines.machines.pc.agentPort = (await agent.listen(0, '127.0.0.1')).port; c.cfg.machines.machines.pc.host = '127.0.0.1';
    const audit = createAuditLog({ dir: path.join(c.dataDir, 'audit') }), gate = createGate({ audit, bus: createBus(), clientCount: () => 0, dataDir: c.dataDir, timeoutMs: 1000 });
    const router = createToolRouter({ cfg: c.cfg, policy: createPolicy(c.cfg.policy, { getMode: () => 'manual' }), gate, audit, tokens: () => loadTokens(c.cfg).machines.pc[0] });
    const call = { name: 'run_user_script', arguments: JSON.stringify({ name: 'calc', args: '{"expr":"47*86"}' }) };
    const r = await router.invoke(call, { target: 'pc', source: 'user' });
    assert.equal(r.ok, true, r.content); assert.match(r.content, /4042/); assert.equal(JSON.parse(r.data.stdout).value, 4042);
    // the owner's choice (S-45): a script that only computes runs unasked in a chat that has read outside content, and its answer keeps a clean chat clean
    assert.equal(r.computed, true); assert.equal(taintOf('run_user_script', r), null);
    const failed = await router.invoke({ ...call, arguments: JSON.stringify({ name: 'calc', args: '{"expr":"1/0"}' }) }, { target: 'pc', source: 'user' }); assert.equal(taintOf('run_user_script', failed), null);
    assert.equal((await router.invoke(call, { target: 'pc', source: 'user', tainted: true })).ok, true);
    // without the mark, or with a tier above T0, nothing changes: it asks, and nobody is there
    for (const change of [{ computes: undefined }, { tier: 'T1' }]) {
      const before = c.cfg.scripts.scripts; c.cfg.scripts.scripts = before.map((s) => ({ ...s, ...change }));
      const asks = await router.invoke(call, { target: 'pc', source: 'user', tainted: true }); assert.equal(asks.ok, false); assert.equal(asks.computed, undefined);
      c.cfg.scripts.scripts = before;
    }
  } finally { await agent?.close(); c.cleanup(); }
});

test('what they are for brings them back into a long chat', () => {
  for (const q of ['what is 15% of 80?', '¿cuánto es el 15 por ciento de 80?', 'how many days until my exam?', '¿cuántos días faltan para el examen?', 'combien de jours avant Noël ?', 'convert 5 miles to km', 'the boiling point of water in fahrenheit', 'black-scholes price of a call', 'a truth table for A and B', 'solve these simultaneous equations', 'the breakeven of this straddle', 'roll 2 dice', 'is this base64?', 'what do I need to get in the final for a 70 average, my marks are here', 'when am I free today? free time between them', 'what are the greeks of this option?', 'what mixes with 8A on the camelot wheel?', 'tracks at 124 bpm', '200 in binary', 'what is 47 * 86', 'the standard deviation of these', 'desviación típica', 'how many IB points is that?']) assert.ok(categoryScores(q).scripts > 0, q);
  for (const q of ['I have no option but to go', 'he converted to Islam', 'the days until then were long', 'many people read his script', 'a hundred percent sure']) assert.equal(categoryScores(q).scripts, 0, q);
});
