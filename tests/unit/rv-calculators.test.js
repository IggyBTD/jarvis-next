// From the review of 2026-12-29 (docs/decisions.md, RV).
// Wrong answers of the ready-made calculators. The expected values are worked out by hand or are the textbook ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DIR } from '../../scripts/pin-scripts.js';

const run = (name, args) => {
  const env = { ...process.env, ...Object.fromEntries(Object.entries(args).map(([k, v]) => [`JARVIS_ARG_${k.toUpperCase()}`, String(v)])) };
  return JSON.parse(spawnSync(process.execPath, [path.join(DIR, `${name}.js`)], { env, encoding: 'utf8' }).stdout);
};
const near = (a, b, rel = 1e-8) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= rel * Math.max(1e-12, Math.abs(b)), `${a} is not ${b}`);
const complex = (z, o = {}) => run('complex', { z, ...o });

test('complex: imaginary parts of two and more digits', () => {
  assert.equal(complex('3+10i').value, '3 + 10i');
  assert.equal(complex('1.25i').value, '1.25i');
  assert.equal(complex('(12+25i)/(3-i)').value, '1.1 + 8.7i'); // (12+25i)(3+i)/10
  assert.equal(complex('10cis(30)').value, '8.660254038 + 5i');
  near(complex('3+10i').modulus, Math.sqrt(109));
  assert.equal(complex('2e3i').value, '2000i');
  assert.equal(complex('100e^(i*pi)').value, '-100');
});

test('complex: the root of a negative number is the principal one, and 0 to a negative power is refused', () => {
  assert.equal(complex('sqrt(-4)').value, '2i');
  near(complex('(-8)^(1/3)').modulus, 2);
  assert.equal(complex('(-8)^(1/3)').argument_degrees, 60);
  assert.match(complex('0^(-0.5)').error, /zero/);
});

test('sequence: which term a number is, also with a negative ratio and when nothing changes', () => {
  assert.equal(run('sequence', { terms: '3,-6,12', find: 12 }).position, 3);
  assert.equal(run('sequence', { terms: '3,-6,12', find: -96 }).position, 6); // 3 * (-2)^5
  assert.equal(run('sequence', { terms: '3,-6,12', find: 6 }).position, 'not a term of it');
  assert.equal(run('sequence', { terms: '5,5,5', find: 5 }).position, 1);
  assert.equal(run('sequence', { first: 4, ratio: 1, find: 4 }).position, 1);
  assert.equal(run('sequence', { first: 4, ratio: -1, find: -4 }).position, 2);
  assert.equal(run('sequence', { first: 1, ratio: 0.5, find: 1e-12 }).position, 'not a term of it');
});

test('sequence: very small terms are told apart', () => {
  const r = run('sequence', { terms: '1e-12,2e-12,4e-12' });
  assert.deepEqual([r.kind, r.ratio], ['geometric', 2]);
  assert.equal(run('sequence', { terms: '1000000,1000001,1000003' }).kind, 'neither arithmetic nor geometric');
  assert.equal(run('sequence', { terms: '0.1,0.2,0.3' }).kind, 'arithmetic');
});

test('grade_needed: weights as fractions of one, and a mark out of 0', () => {
  const r = run('grade_needed', { done: '80 @ 0.4; 70 @ 0.2', target: 75 }); // (75 - 32 - 14) / 0.4
  assert.deepEqual([r.weight_left, r.needed_in_the_rest], [0.4, 72.5]);
  assert.equal(run('grade_needed', { done: '80 @ 0.4; 70 @ 0.2', target: 75, left: '40%' }).needed_in_the_rest, 72.5);
  assert.equal(run('grade_needed', { done: '80 @ 1%' }).weight_left, 99); // said as a percent, it is one
  assert.equal(run('grade_needed', { done: '80 @ 40; 70 @ 20', target: 75 }).needed_in_the_rest, 72.5);
  assert.match(run('grade_needed', { done: '0/0 @ 50' }).error, /out of 0/);
});

test('free_time: am and pm are refused, not read as the morning, and a point in time blocks nothing', () => {
  for (const busy of ['2026-12-29 2:00-3:00 pm', '2026-12-29 2:00-3:00pm', '2026-12-29 2pm-3pm', '2026-12-29 9:00 a.m. - 10:00']) assert.match(run('free_time', { busy }).error, /24 hour/, busy);
  assert.deepEqual(run('free_time', { busy: '2026-12-29 14:00-15:00 PM review' }).days[0].free, ['08:00-14:00', '15:00-22:00']);
  assert.deepEqual(run('free_time', { busy: '2026-12-29 12:00-12:00' }).days[0].free, ['08:00-22:00']);
});

test('convert: a small prefix on bits or tonnes is not guessed at', () => {
  for (const [from, to] of [['mb', 'kb'], ['mB', 'B'], ['pt', 'l'], ['mt', 'kg']]) assert.ok(run('convert', { value: 5, from, to }).error, from);
  assert.equal(run('convert', { value: 5, from: 'Mb', to: 'kb' }).result, 5000);
  assert.equal(run('convert', { value: 8, from: 'Mbit', to: 'MB' }).result, 1);
  near(run('convert', { value: 1, from: 'GB', to: 'GiB' }).result, 1e9 / 2 ** 30);
  assert.equal(run('convert', { value: 2, from: 'kt', to: 'km/h' }).result, 3.704);
});

test('convert: newton metres, and a bare C or F as a degree inside a compound unit', () => {
  assert.equal(run('convert', { value: 10, from: 'Nm', to: 'J' }).result, 10);
  assert.equal(run('convert', { value: 2, from: 'kNm', to: 'N m' }).result, 2000);
  assert.equal(run('convert', { value: 1, from: 'cal/(g C)', to: 'J/(kg K)' }).result, 4184);
  assert.equal(run('convert', { value: 1, from: 'BTU/(lb F)', to: 'J/(kg K)' }).result, 4186.8);
  assert.equal(run('convert', { value: 3, from: 'J/C', to: 'V' }).result, 3); // here C is the coulomb
  assert.equal(run('convert', { value: 5, from: 'nm', to: 'm' }).result, 5e-9);
  near(run('convert', { value: 30, from: 'mpg', to: 'l/100km' }).result, 235.2145833 / 30);
  near(run('convert', { value: 1, from: 'atm', to: 'psi' }).result, 14.69594878);
  assert.equal(run('convert', { value: 100, from: 'C', to: 'F' }).result, 212);
});

test('money: a target already reached takes no time', () => {
  const r = run('money', { do: 'grow', amount: 5000, rate_percent: 3, target: 1000 });
  assert.deepEqual([r.years_needed, r.note], [0, 'already reached']);
  near(run('money', { amount: 1000, rate_percent: 7, target: 2000 }).years_needed, Math.log(2) / Math.log(1.07));
  assert.equal(run('money', { amount: 1000, rate_percent: 5, years: 10 }).end_value, 1628.89);
  assert.equal(run('money', { deposit: 100, rate_percent: 6, years: 5 }).end_value, 6977);
  assert.equal(run('money', { do: 'loan', amount: 10000, rate_percent: 6, years: 3 }).payment, 304.22);
  assert.match(run('money', { do: 'loan', amount: 10000, rate_percent: 6, years: 3, per_year: 0 }).error, /per_year/);
});

test('probability: p and area may be written as a percent', () => {
  near(run('probability', { dist: 'binomial', n: 10, p: '30%', x: 3 })['P(X=x)'], 0.266827932);
  near(run('probability', { dist: 'binomial', n: 10, p: 0.3, x: 3 })['P(X<=x)'], 0.6496107184);
  near(run('probability', { dist: 'normal', area: '97.5%' }).x, 1.959963985);
  near(run('probability', { dist: 'poisson', mean: 4, x: 2 })['P(X=x)'], 8 * Math.exp(-4));
  near(run('probability', { dist: 'normal', to: 1.96 }).probability, 0.9750021049);
});
