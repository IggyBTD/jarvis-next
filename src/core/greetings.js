// What JARVIS says when a page is entered: one hand-written line, chosen from what is true right now (the clock, the date,
// the last visit and, with the server, a few facts from the calendar: server/core/day-facts.js). Pure: no DOM, no storage.
// Times are the machine's own (Madrid). A line is at most 60 characters, ends with a full stop or a question mark and says "sir" once.
// {n}, {subject}, {title}, {month} are filled in; a line whose blank cannot be filled, or that gets too long, is left out.
export const MAX = 60;
export const WINDOW = 15; // a line is not shown again while it is among the last this many
const AWAY_DAYS = 5;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Easter Sunday (the anonymous Gregorian computus)
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return new Date(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}
export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayNum = (key) => Math.round(Date.parse(`${key}T00:00:00Z`) / 86_400_000);

// Days off in the city of Madrid that are the same every year, and the two that move with Easter.
function dayOff(d) {
  const md = dayKey(d).slice(5);
  if (['01-01', '01-06', '05-01', '05-02', '05-15', '08-15', '10-12', '11-01', '11-09', '12-06', '12-08', '12-25'].includes(md)) return true;
  const diff = dayNum(dayKey(d)) - dayNum(dayKey(easter(d.getFullYear())));
  return diff === -3 || diff === -2;
}

const G = [];
const add = (id, weight, when, lines, urgent = null) => G.push({ id, weight, when, lines, urgent });

// ---- the time of day -----------------------------------------------------------------------------------------------------------
add('night', 4, (c) => c.h < 5, [
  'Still up, sir.', 'The small hours, sir. I shall keep my voice down.', 'It is tomorrow already, sir. Technically.', 'The house is quiet, sir. You are not.',
  'Late even by Madrid standards, sir.', 'I see sleep has been postponed again, sir.', 'At your service, sir, whatever the hour claims to be.', 'The night shift, sir. Very well.',
  'Your pillow has been asking after you, sir.', 'Burning the midnight oil, sir. And some after it.',
]);
add('early', 4, (c) => c.h >= 5 && c.h < 8, [
  'Good morning, sir. You are up before the city.', 'An early start, sir. I am mildly impressed.', 'Good morning, sir. The sun is still considering it.', 'Up with the bakers, sir.',
  'Good morning, sir. Coffee first, I suggest.', 'This is early, sir. Is all well with the alarm clock?', 'Good morning, sir. Gently does it.', 'The day has barely started, sir, and here you are.',
]);
add('morning', 4, (c) => c.h >= 8 && c.h < 12, [
  'Good morning, sir.', 'Good morning, sir. Ready when you are.', 'Morning, sir. The machine is warm.', 'Good morning, sir. Where shall we begin?',
  'Good morning, sir. A promising hour.', 'A fine morning to get something done, sir.', 'Good morning, sir. I have been up all night.', 'Morning, sir. One thing at a time.',
]);
add('noon', 4, (c) => c.h >= 12 && c.h < 14, [
  'Good day, sir.', 'Midday, sir. The morning has been filed.', 'Good afternoon, sir, though lunch may disagree.', 'Nearly lunch, sir, by local reckoning.',
  'Half the day remains, sir. The better half.', 'Good day, sir. What can I take off your hands?',
]);
add('afternoon', 4, (c) => c.h >= 14 && c.h < 20, [
  'Good afternoon, sir.', 'Good afternoon, sir. The siesta is optional.', 'Afternoon, sir. Still plenty of day left.', 'Good afternoon, sir. What needs doing?',
  'The afternoon is yours, sir.', 'Good afternoon, sir. I have nothing better to do.', 'Afternoon, sir. Shall we make it a useful one?', 'Good afternoon, sir. All systems mildly enthusiastic.',
]);
add('evening', 4, (c) => c.h >= 20 && c.h < 23, [
  'Good evening, sir.', 'Good evening, sir. The day is winding down.', 'Evening, sir. One more thing, is it?', 'Good evening, sir. At your disposal.',
  'Dinner hour, sir, or close to it.', 'Good evening, sir. The lamps suit the place.', 'Evening, sir. What is left on the list?', 'Good evening, sir. Madrid is only getting started.',
]);
add('late', 4, (c) => c.h >= 23, [
  'A late one, sir.', 'Good evening, sir, what remains of it.', 'Nearly midnight, sir.', 'One last thing before bed, sir. So they all say.',
  'The day is almost out, sir.', 'Working late, sir. I will be brief.',
]);
// always true, so there is something left when the rest have just been said
add('any', 1, () => true, [
  'At your service, sir.', 'Ready, sir.', 'Sir. I am listening.', 'Yes, sir.', 'What shall it be, sir?', 'Go ahead, sir.', 'All yours, sir.', 'How may I be useful, sir?',
  'The floor is yours, sir.', 'Standing by, sir.', 'You rang, sir.', 'Present and correct, sir.', 'Always a pleasure, sir.', 'Where were we, sir?', 'Say the word, sir.',
  'I am all ears, sir. Figuratively.', 'Everything is where you left it, sir.', 'Your move, sir.',
]);

// ---- the day of the week -------------------------------------------------------------------------------------------------------
add('monday', 4, (c) => c.dow === 1 && c.h >= 5 && c.h < 20 && !c.off, [
  'Monday, sir. My condolences.', 'A new week, sir. Unused, so far.', 'Monday again, sir. It does keep happening.', 'Good Monday, sir, if such a thing exists.', 'Monday, sir. We shall get through it.',
]);
add('tuesday', 2, (c) => c.dow === 2 && c.h >= 5, ['Tuesday, sir. Monday survived.', 'A solid Tuesday, sir. Unremarkable, so far.', 'Tuesday, sir. The week is under way.']);
add('wednesday', 2, (c) => c.dow === 3 && c.h >= 5, ['Wednesday, sir. Halfway.', 'The middle of the week, sir. Downhill from lunch.', 'Wednesday, sir. Steady as she goes.']);
add('thursday', 2, (c) => c.dow === 4 && c.h >= 5, ['Thursday, sir. Friday is in sight.', 'Thursday, sir. Nearly there.', 'Thursday, sir, the understudy to Friday.']);
add('friday', 3, (c) => c.dow === 5 && c.h >= 5 && c.h < 14, ['Friday, sir. Chin up.', 'Friday at last, sir.', 'Friday morning, sir. The hopeful kind.']);
add('fridayAfternoon', 6, (c) => c.dow === 5 && c.h >= 14, [
  'Friday afternoon, sir. The good part.', 'The weekend is at the door, sir.', 'Friday, sir. You made it.', 'That is the week seen off, sir, more or less.', 'Friday evening, sir. Ambitions may be lowered.',
]);
add('saturday', 5, (c) => c.dow === 6 && c.h >= 5, [
  'Saturday, sir. No bells.', 'Good Saturday, sir. Take it slowly.', 'The weekend, sir. And you chose to spend it here.', 'Saturday, sir. A day for projects.', 'Saturday, sir. I shall pretend to relax too.',
]);
add('sunday', 5, (c) => c.dow === 0 && c.h >= 5 && c.h < 18, ['Sunday, sir. A gentle one, I hope.', 'Good Sunday, sir.', 'Sunday, sir. No hurry whatsoever.', 'A quiet Sunday, sir. Long may it last.']);
add('sundayEvening', 6, (c) => c.dow === 0 && c.h >= 18, [
  'Sunday evening, sir. Monday has been warned.', 'The last of the weekend, sir. Spend it well.', 'Sunday evening, sir. Bag packed, or nearly.', 'Sunday night, sir. An early one would be heroic.',
]);

// ---- seasons and fixed days ----------------------------------------------------------------------------------------------------
add('newMonth', 6, (c) => c.d === 1 && c.md !== '01-01' && c.md !== '05-01' && c.md !== '11-01', ['The first of {month}, sir.', '{month} already, sir.', 'A fresh month, sir. {month}, to be exact.', 'Welcome to {month}, sir.']);
add('advent', 6, (c) => c.m === 12 && c.d < 24, [
  '{n} days to Christmas, sir.', 'Christmas in {n} days, sir. I am counting.', '{n} days until Christmas, sir. No pressure.', 'Only {n} days to Christmas, sir.',
]);
add('adventAny', 3, (c) => c.m === 12 && c.d < 24, [
  'Merry Christmas, sir, a little early.', 'December, sir. The turrón is out.', 'Christmas is coming, sir. Lights and all.', 'It is beginning to look like Christmas, sir.',
]);
add('christmasEve', 40, (c) => c.md === '12-24', [
  'Merry Christmas Eve, sir.', 'Nochebuena, sir. Leave room for dinner.', 'Christmas Eve, sir. Nearly there.', 'It is Christmas Eve, sir. Stockings at the ready.', 'Merry Christmas, sir. Tonight is the night.',
]);
add('christmas', 60, (c) => c.md === '12-25', [
  'Merry Christmas, sir.', 'A very merry Christmas to you, sir.', 'Merry Christmas, sir. You should be at the table.', 'Happy Christmas, sir. I did not wrap anything.',
  'Christmas Day, sir. All else can wait.', 'Feliz Navidad, sir. And merry Christmas.',
]);
add('stStephen', 30, (c) => c.md === '12-26', ['Merry Christmas still, sir. Leftovers await.', 'The day after Christmas, sir. Move gently.', 'Boxing Day, sir. The quiet one.']);
add('christmastide', 8, (c) => (c.m === 12 && c.d > 26 && c.d < 31) || (c.m === 1 && c.d > 1 && c.d < 5), [
  'Still Christmas, sir. The calendar says so.', 'Merry Christmas, sir. It is not over until Reyes.', 'The lazy days of Christmas, sir.',
]);
add('newYearsEve', 40, (c) => c.md === '12-31', ['New Year\'s Eve, sir. Count your grapes.', 'The last day of the year, sir.', 'Nochevieja, sir. Twelve grapes, no cheating.', 'One evening of this year left, sir.']);
add('newYear', 40, (c) => c.md === '01-01', ['Happy New Year, sir.', 'Happy New Year, sir. A clean slate.', 'A new year, sir. I have changed nothing.', 'The first of January, sir. Go gently.']);
add('reyesEve', 30, (c) => c.md === '01-05', ['The Three Kings ride tonight, sir.', 'Reyes eve, sir. Shoes out.', 'Cabalgata day, sir. Mind the flying sweets.']);
add('reyes', 40, (c) => c.md === '01-06', ['Happy Reyes, sir.', 'Feliz día de Reyes, sir.', 'The Three Kings have been, sir.', 'Roscón day, sir. Beware the bean.']);
add('maundy', 20, (c) => c.easterDiff === -3 || c.easterDiff === -2, ['A quiet Semana Santa, sir.', 'Easter week, sir. Torrijas are in order.', 'Semana Santa, sir. The city has slowed down.']);
add('easter', 30, (c) => c.easterDiff === 0, ['Happy Easter, sir.', 'Easter Sunday, sir. Chocolate is permitted.']);
add('mayDay', 30, (c) => c.md === '05-01', ['The first of May, sir. Rest is the point.', 'Labour Day, sir. I see you are ignoring it.']);
add('secondMay', 30, (c) => c.md === '05-02', ['The second of May, sir. Madrid\'s own day.', 'A Madrid holiday, sir. The Dos de Mayo.']);
add('sanIsidro', 30, (c) => c.md === '05-15', ['Happy San Isidro, sir.', 'San Isidro, sir. Rosquillas are expected.', 'Madrid\'s patron has the day, sir.']);
add('assumption', 30, (c) => c.md === '08-15', ['The fifteenth of August, sir. Madrid is empty.', 'A holiday in deep summer, sir.']);
add('hispanidad', 30, (c) => c.md === '10-12', ['The twelfth of October, sir. No school bells.', 'Fiesta Nacional, sir. Enjoy the day.']);
add('allSaints', 30, (c) => c.md === '11-01', ['All Saints, sir. A still sort of day.', 'The first of November, sir. Buñuelos weather.']);
add('almudena', 30, (c) => c.md === '11-09', ['La Almudena, sir. A day off for the city.']);
add('constitution', 30, (c) => c.md === '12-06', ['Constitution Day, sir.', 'The sixth of December, sir. A holiday, officially.']);
add('immaculate', 30, (c) => c.md === '12-08', ['The eighth of December, sir. A day off.', 'La Inmaculada, sir. Christmas lights permitted.']);
add('summer', 3, (c) => c.m === 7 || c.m === 8, ['Summer, sir. Stay in the shade.', 'A warm season, sir. Drink something cold.', 'Madrid in summer, sir. Courageous.', 'Summer, sir. The fans are doing their best.']);

// ---- visits --------------------------------------------------------------------------------------------------------------------
add('away', 25, (c) => c.away >= AWAY_DAYS, ['Welcome back, sir.', 'Ah, sir. It has been a while.', 'Good to see you again, sir.', 'Welcome back, sir. Nothing has caught fire.', 'You return, sir. I kept the lights on.']);
add('first', 2, (c) => c.count === 0 && c.h >= 5 && c.away < AWAY_DAYS, ['First call of the day, sir.', 'There you are, sir.', 'And so it begins, sir.', 'Good to see you, sir.']);
add('again', 3, (c) => c.count >= 6, ['Back again, sir.', 'Hello again, sir.', 'We meet again, sir. And again.', 'You cannot stay away, sir.', 'Once more, sir, with feeling.']);

// ---- the calendar --------------------------------------------------------------------------------------------------------------
add('birthday', 80, (c) => c.f?.birthday, ['Happy birthday, sir.', 'Many happy returns, sir.', 'Happy birthday, sir. One year wiser, allegedly.'], () => 'birthday');
add('soon', 30, (c) => c.f?.next && c.f.next.minutes >= 2 && c.f.next.minutes <= 60, [
  '{title} in {n} minutes, sir.', 'In {n} minutes, sir: {title}.', '{n} minutes until {title}, sir.', 'Something in the diary in {n} minutes, sir.',
], (c) => `soon:${c.f.next.title}`);
add('examToday', 30, (c) => c.f?.exam?.inDays === 0, [
  '{subject} today, sir. You have this.', '{subject} exam today, sir. Breathe first.', 'Exam day, sir. Read every question twice.', 'Exam day, sir. Steady hand, clear head.', 'The exam is today, sir. Best of luck.',
], () => 'exam0');
add('examTomorrow', 20, (c) => c.f?.exam?.inDays === 1, [
  '{subject} tomorrow, sir.', 'The {subject} exam is tomorrow, sir.', 'Exam tomorrow, sir. Sleep counts as revision.', 'An exam tomorrow, sir. Shall we go over it?',
], () => 'exam1');
add('examSoon', 7, (c) => c.f?.exam?.inDays >= 2 && c.f.exam.inDays <= 14, [
  '{n} days to the {subject} exam, sir.', '{subject} in {n} days, sir. Ample, if we start.', 'Next exam in {n} days, sir.', '{n} days until the next exam, sir. Noted.',
]);
add('examMany', 4, (c) => c.f?.examsLeft >= 3, ['Exam season, sir. One paper at a time.', '{left} exams ahead, sir. In order, calmly.', 'Exam season, sir. I will keep the kettle on.']);
add('examOneDown', 12, (c) => c.f?.examsOverDays != null && c.f.examsOverDays <= 1 && c.f.examsLeft > 0, ['One exam down, sir.', 'That one is behind you, sir. On to the next.', 'One fewer to worry about, sir.']);
add('examsDone', 14, (c) => c.f?.examsOverDays != null && c.f.examsOverDays <= 4 && c.f.examsLeft === 0 && !c.f.partial, [
  'Exams done, sir. Well earned.', 'That was the last of them, sir.', 'No exams left in sight, sir. Breathe out.', 'The exams are over, sir. Do something idle.',
]);
const long = (c) => c.f?.holidays?.long;
add('holidaysFirst', 25, (c) => long(c) && c.since === 0, ['The holidays have begun, sir.', 'School is out, sir. Officially.', 'First day of the holidays, sir. No bells.', 'Holidays, sir. You may now sleep in.']);
add('holidays', 7, (c) => long(c) && c.since > 0 && c.left > 0, ['Holidays, sir. A fine time for projects.', 'No school today, sir. Only ambitions.', 'Enjoying the holidays, I trust, sir.', 'The holidays continue, sir. Long may they.']);
add('holidaysSoon', 8, (c) => long(c) && c.since < -1 && c.since >= -10, ['{n} days to the holidays, sir.', 'The holidays are {n} days off, sir.', 'Holidays in {n} days, sir. Hold on.']);
add('holidaysTomorrow', 14, (c) => long(c) && c.since === -1, ['The holidays start tomorrow, sir.', 'One day to go until the holidays, sir.']);
add('holidaysLast', 25, (c) => long(c) && c.left === 0 && c.h >= 16, ['School again tomorrow, sir. My sympathies.', 'Last evening of the holidays, sir.', 'The holidays end tonight, sir. Alarm set.']);
add('dayOff', 8, (c) => c.f?.holidays && !long(c) && c.since >= 0 && c.left >= 0, ['A day off, sir. Use it freely.', 'No school today, sir. Enjoy it.', 'A free day on the calendar, sir.']);
add('busy', 6, (c) => c.f?.busy >= 4 && c.h < 13, ['A full day ahead, sir.', '{busy} things in the diary today, sir.', 'A busy one today, sir. Pace yourself.', 'The diary is crowded today, sir.']);
add('free', 4, (c) => c.f && !c.f.partial && c.f.busy === 0 && c.f.exam?.inDays !== 0 && c.h >= 7 && c.h < 18, [
  'Nothing in the diary today, sir.', 'A clear diary, sir. Rare and precious.', 'The day is unclaimed, sir.', 'No appointments today, sir. Bliss.',
]);

// every line, by group: for the tests and for reading them all
export const GROUPS = G.map((g) => ({ id: g.id, lines: g.lines }));
export const isGreeting = (text) => G.some((g) => g.lines.some((t) => new RegExp(`^${t.replace(/[.?\\]/g, '\\$&').replace(/\{\w+\}/g, '.+')}$`).test(text)));

function context(now, f, seen) {
  const today = dayKey(now);
  const c = { h: now.getHours(), dow: now.getDay(), d: now.getDate(), m: now.getMonth() + 1, md: today.slice(5), f, off: dayOff(now) };
  c.easterDiff = dayNum(today) - dayNum(dayKey(easter(now.getFullYear())));
  c.away = seen.last ? dayNum(today) - dayNum(dayKey(new Date(seen.last))) : 0;
  c.count = seen.day === today ? seen.count ?? 0 : 0;
  c.since = f?.holidays ? dayNum(today) - dayNum(f.holidays.first) : null; // days since the holidays began (below 0: still to come)
  c.left = f?.holidays ? dayNum(f.holidays.last) - dayNum(today) : null;  // days of them after today
  return c;
}

function fill(line, id, c) {
  const n = id.startsWith('advent') ? 25 - c.d : id === 'soon' ? c.f.next.minutes : id === 'examSoon' ? c.f.exam.inDays : id === 'holidaysSoon' ? -c.since : null;
  const values = { n, month: MONTHS[c.m - 1], subject: c.f?.exam?.subject, title: c.f?.next?.title, left: c.f?.examsLeft, busy: c.f?.busy };
  let missing = false;
  const text = line.replace(/\{(\w+)\}/g, (_, k) => { const v = values[k]; if (v == null || v === '') missing = true; return String(v); });
  return missing || text.length > MAX ? null : text;
}

/**
 * One line for now. seen is what the last call returned as seen (kept by the caller): { recent, told, last, day, count }.
 * facts is what /api/day answered, or null. Something that cannot wait (an exam today or tomorrow, an appointment within the
 * hour, a birthday) is said the first time, whatever else is true; after that it takes its turn with the rest.
 */
export function greeting({ now = new Date(), facts = null, seen = {}, random = Math.random } = {}) {
  const c = context(now, facts, seen), today = dayKey(now);
  const recent = seen.recent ?? [], told = (seen.day === today && seen.told) || [];
  const open = G.filter((g) => g.when(c)).map((g) => ({ g, lines: g.lines.map((t) => [t, fill(t, g.id, c)]).filter(([t, x]) => x && !recent.includes(t)) })).filter((x) => x.lines.length);
  const first = open.find((x) => x.g.urgent && !told.includes(x.g.urgent(c)));
  let pick = first;
  if (!pick) {
    let r = random() * open.reduce((s, x) => s + x.g.weight, 0);
    pick = open.find((x) => (r -= x.g.weight) < 0) ?? open.at(-1);
  }
  const [line, text] = pick.lines[Math.min(pick.lines.length - 1, Math.floor(random() * pick.lines.length))];
  return {
    text,
    seen: { recent: [...recent, line].slice(-WINDOW), told: pick.g.urgent ? [...told, pick.g.urgent(c)].slice(-8) : told, last: now.getTime(), day: today, count: c.count + 1 },
  };
}
