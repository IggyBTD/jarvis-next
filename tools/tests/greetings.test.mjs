// The greeting picker (src/core/greetings.js): every situation gives a fitting line, and nothing banned is in the set.
process.env.TZ = 'Europe/Madrid';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { greeting, isGreeting, GROUPS, MAX, WINDOW } = await import('../../src/core/greetings.js');

const all = GROUPS.flatMap((g) => g.lines);
const at = (s) => new Date(s);
const facts = (more = {}) => ({ exam: null, examsLeft: 0, examsOverDays: null, holidays: null, busy: 1, next: null, birthday: false, partial: false, ...more });
// every line one situation can give, and how often each group is chosen
function sample(now, { f = null, seen = {}, n = 3000 } = {}) {
  let k = 0;
  const random = () => { k = (k + 0.6180339887) % 1; return k; };
  const got = new Map();
  for (let i = 0; i < n; i++) { const t = greeting({ now, facts: f, seen, random }).text; got.set(t, (got.get(t) ?? 0) + 1); }
  return got;
}
const groupOf = (text) => GROUPS.find((g) => g.lines.some((l) => new RegExp(`^${l.replace(/[.\\]/g, '\\$&').replace(/\{\w+\}/g, '.+')}$`).test(text)))?.id;
const groups = (now, o) => new Set([...sample(now, o).keys()].map(groupOf));
const share = (now, id, o) => [...sample(now, o)].filter(([t]) => groupOf(t) === id).reduce((s, [, n]) => s + n, 0) / 3000;

test('the set: well over 100 lines, each short, ending in a full stop or a question mark, saying sir, no banned words', () => {
  assert.ok(all.length > 200, String(all.length));
  assert.equal(new Set(all).size, all.length, 'no line twice');
  for (const l of all) {
    assert.ok(l.length <= MAX, l);
    assert.match(l, /[.?]$/, l);
    assert.doesNotMatch(l, /happy holidays|season'?s greetings|!|—|–|\p{Extended_Pictographic}|missed you/iu, l);
    assert.equal(l.match(/\bsir\b/gi)?.length ?? (l === 'Feliz Navidad, sir. And merry Christmas.' ? 1 : 0), 1, l);
  }
});

test('time of day, around the edges', () => {
  for (const [time, id] of [['00:00', 'night'], ['04:59', 'night'], ['05:00', 'early'], ['08:00', 'morning'], ['12:00', 'noon'], ['14:00', 'afternoon'], ['20:00', 'evening'], ['23:00', 'late']]) {
    assert.ok(groups(at(`2026-02-11T${time}:00`)).has(id), `${time} ${id}`);
  }
  assert.ok(!groups(at('2026-02-11T23:59:00')).has('night'));
});

test('fixed days and seasons', () => {
  for (const [date, id, min] of [['2026-12-24T18:00', 'christmasEve', 0.7], ['2026-12-25T10:00', 'christmas', 0.8], ['2026-12-26T10:00', 'stStephen', 0.6], ['2026-12-31T23:59', 'newYearsEve', 0.6], ['2027-01-01T00:00', 'newYear', 0.6], ['2027-01-05T12:00', 'reyesEve', 0.5], ['2027-01-06T12:00', 'reyes', 0.6], ['2027-03-28T12:00', 'easter', 0.5], ['2027-03-26T12:00', 'maundy', 0.4], ['2027-05-01T12:00', 'mayDay', 0.5], ['2027-05-15T12:00', 'sanIsidro', 0.5], ['2027-10-12T12:00', 'hispanidad', 0.5], ['2026-12-06T12:00', 'constitution', 0.4], ['2026-12-08T12:00', 'immaculate', 0.4], ['2027-02-01T12:00', 'newMonth', 0.2], ['2028-02-29T12:00', 'tuesday', 0.05], ['2027-07-14T12:00', 'summer', 0.1], ['2026-12-23T12:00', 'advent', 0.2], ['2026-12-28T12:00', 'christmastide', 0.3]]) {
    assert.ok(share(at(`${date}:00`), id) >= min, `${date} ${id} ${share(at(`${date}:00`), id)}`);
  }
  assert.ok([...sample(at('2026-12-23T12:00:00')).keys()].some((t) => t.includes('2 days')));
});

test('days of the week, visits and a long absence', () => {
  assert.ok(groups(at('2027-02-08T10:00:00')).has('monday'));
  assert.ok(!groups(at('2027-10-11T21:00:00')).has('monday'), 'not in the evening');
  assert.ok(groups(at('2027-02-12T17:00:00')).has('fridayAfternoon'));
  assert.ok(groups(at('2027-02-13T11:00:00')).has('saturday'));
  assert.ok(groups(at('2027-02-14T20:00:00')).has('sundayEvening'));
  const now = at('2027-02-10T10:00:00');
  assert.ok(share(now, 'away', { seen: { last: at('2027-02-01T10:00:00').getTime() } }) > 0.5);
  assert.ok(groups(now, { seen: { day: '2027-02-10', count: 8, last: now.getTime() } }).has('again'));
  assert.ok(groups(now, { seen: { day: '2027-02-09', count: 8, last: now.getTime() - 86_400_000 } }).has('first'), 'a new day counts from zero');
});

test('the calendar: exams, holidays, a full or free day, the next thing, a birthday', () => {
  const now = at('2027-02-10T10:00:00'); // a Wednesday
  const has = (f, id) => assert.ok(groups(now, { f: facts(f) }).has(id), `${id} ${[...groups(now, { f: facts(f) })]}`);
  has({ exam: { inDays: 0, subject: 'Maths' }, examsLeft: 1 }, 'examToday');
  has({ exam: { inDays: 1, subject: '' }, examsLeft: 1 }, 'examTomorrow');
  has({ exam: { inDays: 6, subject: 'Física' }, examsLeft: 4 }, 'examSoon');
  has({ exam: { inDays: 6, subject: 'Física' }, examsLeft: 4 }, 'examMany');
  has({ exam: { inDays: 4, subject: '' }, examsLeft: 1, examsOverDays: 0 }, 'examOneDown');
  has({ examsOverDays: 1 }, 'examsDone');
  has({ holidays: { first: '2027-02-10', last: '2027-02-21', long: true } }, 'holidaysFirst');
  has({ holidays: { first: '2027-02-05', last: '2027-02-21', long: true } }, 'holidays');
  has({ holidays: { first: '2027-02-15', last: '2027-02-21', long: true } }, 'holidaysSoon');
  has({ holidays: { first: '2027-02-11', last: '2027-02-21', long: true } }, 'holidaysTomorrow');
  has({ holidays: { first: '2027-02-10', last: '2027-02-10', long: false } }, 'dayOff');
  has({ busy: 5 }, 'busy');
  has({ busy: 0 }, 'free');
  has({ birthday: true }, 'birthday');
  assert.ok(groups(at('2027-02-10T19:00:00'), { f: facts({ holidays: { first: '2027-02-01', last: '2027-02-10', long: true } }) }).has('holidaysLast'));
  assert.ok(!groups(now, { f: facts({ busy: 0, partial: true }) }).has('free'), 'one calendar did not answer: no claim about a free day');
  assert.ok(!groups(now, { f: null }).has('free'));
});

test('what cannot wait is said the first time, then takes its turn', () => {
  const now = at('2026-12-25T09:00:00');
  const f = facts({ next: { minutes: 40, title: 'Dentist' } });
  const first = greeting({ now, facts: f, random: () => 0 });
  assert.equal(first.text, 'Dentist in 40 minutes, sir.');
  assert.notEqual(groupOf(greeting({ now, facts: f, seen: first.seen, random: () => 0.5 }).text), 'soon');
  const exam = greeting({ now, facts: facts({ exam: { inDays: 0, subject: 'Maths' }, examsLeft: 1 }), random: () => 0 });
  assert.equal(exam.text, 'Maths today, sir. You have this.');
  const long = greeting({ now, facts: facts({ next: { minutes: 59, title: 'x'.repeat(40) } }), random: () => 0.99 });
  assert.ok(long.text.length <= MAX, long.text);
});

test('no repeat within the window, and every line is recognised', () => {
  let seen = {};
  const said = [];
  for (let i = 0; i < 400; i++) {
    const out = greeting({ now: at('2026-12-25T10:00:00'), seen });
    seen = out.seen;
    assert.ok(!said.slice(-WINDOW).includes(out.text), out.text);
    assert.ok(isGreeting(out.text), out.text);
    said.push(out.text);
  }
  assert.ok(!isGreeting('The volume is at thirty percent, sir.'));
});
