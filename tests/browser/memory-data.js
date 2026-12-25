// An invented house book for the tests and pictures of the Memory page: the answer of GET /api/memory.
export function bookOf({ now = Date.now(), convId = 'c-exam', many = 0 } = {}) {
  const day = (n, h = 18) => new Date(new Date(now - n * 86_400_000).setHours(h, 12, 0, 0)).toISOString();
  let n = 0;
  const item = (kind, text, o = {}) => ({ id: `m-${++n}`, kind, text, cues: [], people: [], at: null, until: null, strength: 0.6, uses: 1, lastUsed: null, sure: 'told', sensitive: false, sources: [{ convId, ts: day(n % 9 + 1), quote: text }], was: [], pinned: false, by: 'jarvis', state: 'live', ...o });
  const items = [
    item('fact', 'Studies physics and maths in the last year of school.', { pinned: true, sources: [{ convId, ts: day(3), quote: 'last year of school, physics and maths mostly' }] }),
    item('fact', 'Plays handball on Tuesdays and Saturdays.', { was: [{ text: 'Plays handball on Mondays.', until: day(40) }], sources: [{ convId: 'c-gone', ts: day(5), quote: 'handball moved to Tuesday, Saturday stays' }] }),
    item('fact', 'Has a grandmother in hospital since the start of the month.', { sensitive: true }),
    item('fact', 'Wants to study engineering in Delft.', { sure: 'guess' }),
    item('fact', 'Uses an old ThinkPad for the lathe.', { sure: 'old' }),
    item('habit', 'Wants the answer first and the reasons after it.', { by: 'user', sources: [] }),
    item('habit', 'Prefers metric units and a 24-hour clock.'),
    item('pattern', 'Puts off essays until the evening before, then writes them in one go.', { sources: [1, 6, 12, 20].map((d) => ({ convId, ts: day(d, 23), quote: 'I will do the essay tomorrow' })) }),
    item('own', 'Advised against buying the second-hand lathe: the spindle is worn and parts are no longer made.'),
    item('joke', 'The printer is called "the late Mr. Epson".'),
    item('person', 'Older sister, reads law in Utrecht, home at weekends.', { people: ['Marieke'] }),
    item('person', 'Is looking for a room and has asked for help with the letter.', { people: ['Marieke'] }),
    item('person', 'Physics teacher. Marks strictly and answers mail the same day.', { people: ['Mr. Osei'] }),
    item('thread', 'Physics paper.', { at: day(-1, 9) }),
    item('thread', 'Marieke hears whether she has the room.', { at: day(-6), people: ['Marieke'] }),
    item('thread', 'Return the borrowed torque wrench.', { at: day(2) }),
    item('fact', 'Was learning to play the ukulele.', { state: 'archived' }),
    item('thread', 'Handball final against Leiden.', { state: 'done', at: day(15) }),
    ...Array.from({ length: many }, (_, k) => item(['fact', 'habit', 'person', 'thread'][k % 4], `Invented entry number ${k + 1}, long enough to say something about an ordinary day in the house.`, { people: k % 4 === 2 ? [`Person ${k % 60}`] : [], at: k % 4 === 3 ? day(-k) : null })),
  ];
  const episodes = [
    { id: 'e-1', convId, from: day(1, 17), to: day(1, 18), title: 'Induction, before the physics paper', text: 'Went through five problems on induction. The sign in Lenz\'s law was wrong three times and right twice after that. Agreed to do one more set in the morning.', mood: '', open: ['One more set of problems in the morning'], people: ['Mr. Osei'], cues: [], strength: 0.7, sensitive: false },
    { id: 'e-2', convId: 'c-gone', from: day(1, 9), to: day(1, 9), title: 'Letter for the room', text: 'Wrote a letter for Marieke to the landlord. She sent it the same morning.', mood: '', open: [], people: ['Marieke'], cues: [], strength: 0.5, sensitive: false },
    { id: 'e-3', convId, from: day(4, 20), to: day(4, 21), title: 'The lathe', text: 'Looked at a second-hand lathe. Advised against it. He will think it over.', mood: '', open: [], people: [], cues: [], strength: 0.5, sensitive: false },
    ...Array.from({ length: many ? 60 : 0 }, (_, k) => ({ id: `e-m${k}`, convId, from: day(k + 5, 10), to: day(k + 5, 11), title: `Invented evening ${k}`, text: 'Something was looked up and something was mended.', mood: '', open: [], people: [], cues: [], strength: 0.4, sensitive: false })),
  ];
  return {
    settings: { learn: true, forward: true },
    status: { learning: false, lastSleep: day(0, 3), waiting: 2 },
    story: { at: day(0, 3), lines: [
      { part: 'who', text: 'You are in the last year of school, with physics and maths as the subjects that count.', from: ['m-1'] },
      { part: 'who', text: 'Handball takes two evenings a week and the workshop most of what is left.', from: ['m-2'] },
      { part: 'now', text: 'The physics paper is close, and induction is the weak spot.', from: ['m-14'] },
      { part: 'now', text: 'Marieke is waiting to hear about a room in Utrecht.', from: ['m-11', 'm-15'] },
      { part: 'us', text: 'You want the answer first and the reasons after it, in metric units, and no list where a sentence will do.', from: ['m-6', 'm-7'] },
    ] },
    items, episodes,
  };
}
