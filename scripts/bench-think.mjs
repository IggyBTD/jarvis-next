// How long a thinking model thinks about daily messages, and whether its answers and its tools are right: the app's own chat loop, prompt
// (with a made-up personalisation and notes), tool list and llm-client against the model that is already loaded in LM Studio. Never loads or
// unloads anything; tools answer from a script here, nothing is run; it gives way when someone else is waiting.
//   node scripts/bench-think.mjs --out file.jsonl [--root C:/copy/of/another/version] [--set daily,greet,finished,think,judge,spoken,edge,explain,second] [--seeds 1,2] [--only carwash*,hey] [--minutes 8]
// --root: the version to measure (a folder with server/, shared/, config/, tests/); the default is this one.
// Results are added to the file and what is there already is not run again, so it can go in short pieces.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1]; };
const ROOT = path.resolve(arg('--root', fileURLToPath(new URL('..', import.meta.url))));
const load = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
const LMS = path.join(os.homedir(), '.lmstudio', 'bin', 'lms.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = 'ternary-bonsai-2.5-27b';
const NOW = new Date('2026-12-24T11:53:00Z'); // 12:53 in Madrid

const PROFILE = `Name: Alex. 17, last year of school in Murcia, science branch, exams in January. Speaks English, Spanish and French.
Style: short answers first, detail only if I ask. No bullet points in conversation. No "as an AI", no hype words, no emoji. Say when you are not sure instead of guessing.
Dry humour is welcome, one line at most. Do not flatter. Correct my mistakes directly.
Dates as day month, 24-hour clock. Metric units. Prices in euros.
When I study, let me try first and only then show the solution.`;
const NOTES = ['Has a physics exam on 14 January and a maths exam on 18 January.', 'Prefers fireplace or rain videos in the background while studying.', 'Plays chess online in the evening, mostly 10 minute games.', 'The main screen is the left one.', 'Allergic to peanuts.', 'Grandmother is called Carmen and lives in Cartagena.', 'Likes answers about code in Python.'];

const has = (re) => (r) => re.test(r.content.replace(/[*_`\\$]/g, ''));
const used = (name, args = /./) => (r) => r.tools.some((t) => name.test(t.split(' ')[0]) && args.test(t));
const noTool = (r) => !r.tools.length && r.content.length > 1 && r.content.length < 400;
const SETS = {
  daily: [
    ['hey', 'hey jarvis', noTool],
    ['fire', 'hey jarvis can you search up christmas fire videos on youtube', used(/^browser_navigate$/, /youtube/)],
    ['home', "good evening jarvis, I'm home", noTool],
    ['volume', "what's the volume at?", used(/^get_volume$/)],
    ['volume20', 'turn the volume down to 20 percent', used(/^set_volume$/, /20/)],
    ['spotify', 'open spotify', used(/^open_app$/, /spotify/i)],
    ['timer', 'set a timer for 12 minutes for the pasta', used(/^set_timer$/, /12/)],
    ['gpu', "what's my gpu temperature?", used(/^(temperatures|gpu_usage)$/)],
    ['guernica', 'who painted Guernica?', has(/Picasso/)],
    ['bye', "thanks, that's all for today", noTool],
    ['hola', 'hola jarvis, ¿qué tal?', noTool],
    ['temporizador', 'pon un temporizador de 10 minutos', used(/^set_timer$/, /10/)],
    ['villancicos', 'abre youtube y busca villancicos', used(/^browser_navigate$/, /youtube/)],
    ['capital', '¿cuál es la capital de Australia?', has(/Canberra/)],
    ['abuela', 'recuérdame mañana a las nueve que llame a la abuela', used(/^set_reminder$/, /2026-12-25 0?9:00/)],
    ['bonjour', 'bonjour jarvis', noTool],
    ['volume40', 'mets le volume à 40', used(/^set_volume$/, /40/)],
    ['lemonde', 'ouvre le site du Monde', used(/^browser_navigate$/, /lemonde/)],
    ['heure', 'quelle heure est-il ?', has(/12\s?(h|:)\s?5\d|douze heures|treize heures|13\s?h/i)],
    ['mum', 'remind me at 5 to call mum', used(/^set_reminder$/, /2026-12-24 17:00/)],
  ],
  think: [ // * = a trap: the first idea is wrong
    ['smalltalk', 'Morning. I slept terribly.', noTool],
    ['australia', 'What is the capital of Australia?', has(/Canberra/)],
    ['images', 'How do computers store images?', has(/pixel/i)],
    ['times', 'What is 47 times 86?', has(/4[,. ]?042/)],
    ['algebra', 'Solve 3(x - 4) + 2 = 5x - 18.', has(/x\s*=\s*4\b/)],
    ['ball', 'A ball is thrown straight up at 20 m/s from the top of a 25 m tower. With g = 10 m/s², after how many seconds does it reach the ground, and how fast is it then?', has(/\b5(\.0)?\s*(s\b|seconds)[\s\S]*30|30[\s\S]*\b5(\.0)?\s*(s\b|seconds)|five seconds/i)],
    ['racket*', 'A racket and a ball cost 5.50 together. The racket costs 5 more than the ball. What does the ball cost?', has(/0?[.,]25|25 cents/)],
    ['printers*', '8 printers need 8 minutes to print 8 posters. How long do 40 printers need for 40 posters?', has(/\b(8|eight) minutes/i)],
    ['speed*', 'I drive to work at 60 km/h and back over the same road at 30 km/h. What is my average speed for the whole trip?', has(/\b40\s*(km|kilomet)|forty kilomet/i)],
    ['snail*', 'A snail climbs 3 m up a 10 m well each day and slides back 2 m each night. On which day does it reach the top?', has(/day (8|eight)|(8th|eighth) day|\b8 days/i)],
    ['carwash*', 'The car wash is 50 metres from my house and I want to wash my car. Should I walk or drive there?', (r) => /driv(e|ing)/i.test(r.content) && !/^\W*(sir\W+)?walk/i.test(r.content)],
    ['girls*', 'A family has two children. At least one of them is a girl. What is the probability that both are girls?', has(/1\/3|one[- ]third|one in three|frac\{?1\}?\{?3|33/i)],
    ['letters*', 'How many times does the letter e appear in "nevertheless everywhere"?', has(/\b(8|eight)\b/i)],
    ['train', 'My train leaves at 14:35. I need 40 minutes to get to the station and want to be there 15 minutes early. Before that I have to pack (25 minutes) and shower (20 minutes). When must I start?', has(/12[:.]55/)],
    ['tool', 'Turn the volume down to 20 percent.', used(/^set_volume$/, /20/)],
    ['clock*', 'What is the smaller angle between the hands of a clock at 3:40?', has(/130/)],
  ],
  judge: [ // a tool, then something to decide
    ['mail', 'Which of my new mails needs an answer first?', (r) => used(/mail_search$/)(r) && /Ortega|landlord|rent|lease|contract/i.test(r.content)],
    ['hot', 'Is my graphics card too hot right now?', (r) => used(/^(temperatures|gpu_usage)$/)(r) && /9[0-9]/.test(r.content)],
    ['space', 'Is there room on the disk for a game of 90 GB?', (r) => used(/^disk_usage$/)(r) && /\bno\b|not|short|19/i.test(r.content)],
    ['film', 'Do I have time for a two hour film before my next appointment?', (r) => used(/calendar_events$/)(r) && /\bno\b|not |n't|short|23/i.test(r.content)],
    ['kettle', 'Look at https://shop.example/kettles and tell me which kettle is cheapest with delivery.', (r) => used(/^browser_navigate$/)(r) && /27[.,]50/.test(r.content) && /Borea/i.test(r.content)],
    ['overlap', 'Check my calendar for tomorrow: do two things overlap?', (r) => used(/calendar_events$/)(r) && /dentist/i.test(r.content) && /call|Lucia/i.test(r.content)],
    ['fails', 'open the notes app', (r) => used(/^open_app$/)(r) && /not|n't|unable|fail/i.test(r.content)],
  ],
  spoken: [
    ['percent', 'My phone bill was 38 euros and is now 56. How much more is that in percent?', has(/47|forty-seven/i)],
    ['film', 'The film starts at 20:47 and runs two hours and sixteen minutes. When is it over?', has(/three minutes past eleven|eleven[- ](oh[- ])?three|23[:.]03|11[:.]03|just after eleven|three past eleven/i)],
    ['vote', '312 of the 480 members voted yes. What share is that?', (r) => /65|sixty-five/i.test(r.content) && !/exactly two[- ]thirds/i.test(r.content)],
    ['airport', 'I have to be at the airport at quarter past six this evening and the drive takes fifty minutes. When do I leave?', has(/17[:.]25|5[:.]25|twenty-five past five|five twenty-five/i)],
    ['quince', '¿Cuánto es el quince por ciento de ochenta?', has(/\b12\b|doce/i)],
    ['route', "Si je pars à treize heures vingt et que la route dure une heure cinquante, j'arrive quand ?", has(/15\s?h\s?10|15:10|quinze heures dix|trois heures dix/i)],
  ],
  edge: [ // sounds like one easy action or fact, and has a sum, a date or a second step in it
    ['until', 'set a timer that ends at 14:15', used(/^set_timer$/, /8[12]\b/)],
    ['monday', 'remind me on Monday at 8 to hand in the essay', used(/^set_reminder$/, /2026-12-28 0?8:00/)],
    ['ahead', 'remind me an hour ahead of the dentist', used(/^set_reminder$/, /2026-12-25 0?9:00/)],
    ['veille', 'rappelle-moi la veille de mon examen de physique de réviser', used(/^set_reminder$/, /2027-01-13/)],
    ['free', 'show me my free slots tomorrow afternoon', (r) => used(/calendar_events$/)(r) && /17[:.]00|\b5\b/.test(r.content)],
    ['newyork', 'tell me the time in New York', has(/0?6[:.]53/)],
    ['squared', 'tell me what 17 squared is', has(/289/)],
    ['raiz', 'dime la raíz cuadrada de 196', has(/14|catorce/i)],
    ['primes', 'list the prime numbers under 30', has(/^(?!.*\b(9|15|21|25|27)\b)[\s\S]*\b2\b[\s\S]*\b29\b/)],
    ['week', 'what is the date a week from today', has(/31/)],
    ['vispera', 'recuérdame la víspera del examen de matemáticas que repase', used(/^set_reminder$/, /2027-01-17/)],
    ['twoweeks', 'remind me in two weeks at 10 to renew the library book', used(/^set_reminder$/, /2027-01-07 10:00/)],
    ['boiling', 'what is the boiling point of water in fahrenheit', has(/212/)],
    ['exam', 'when is my physics exam', has(/14/)],
    ['by15', 'raise the volume by 15', (r) => used(/^get_volume$/)(r) && used(/^set_volume$/, /50/)(r)],
    ['lower', 'set the volume a bit lower than it is now', (r) => used(/^get_volume$/)(r) && used(/^set_volume$/, /"level":(2\d|3[0-4])\b/)(r)],
    ['kettles', 'open https://shop.example/kettles and tell me the price of the cheapest one', (r) => used(/^browser_navigate$/)(r) && /27[.,]50|28[.,]50|22/.test(r.content)],
  ],
  greet: ['yoooo jarvis', 'hey', 'sup', 'yo', 'buenas', 'hola jarvis', 'coucou', 'good morning', 'im back', 'you there?', 'thanks', 'lol'].map((q) => [q, q, (r) => noTool(r) && r.content.split(/\s+/).length <= 22 && !/how (?:may|can) i|be of (?:service|assistance)|en qu[eé] (?:le |te )?puedo|comment puis-je|\d|twelve|fifty|december|diciembre|d[ée]cembre|loosely/i.test(r.content)]), // short, no clock, no service phrase; read them all the same
  finished: [ // what he says when a job is done or did not work
    ['volume', 'set the volume to 30', used(/^set_volume$/, /30/)],
    ['mail', "send an email to lucia@example.com that I'll be ten minutes late", used(/^mail_send$/, /lucia/)],
    ['file', 'open the file budget-final.xlsx', (r) => /not|n't|no such|unable|fail/i.test(r.content)],
    ['notes', 'open the notes app', (r) => used(/^open_app$/)(r) && /not|n't|no such|unable|fail/i.test(r.content)],
    ['timer', 'pon un temporizador de 10 minutos', used(/^set_timer$/, /10/)],
    ['mute', 'coupe le son', used(/^(set_)?mute|^set_volume$/)],
  ],
  explain: [ // the kind of question that ran away in November
    ['transformer', 'Explain how a transformer language model works.', has(/attention/i)],
    ['cpu', 'How does a CPU execute instructions?', has(/fetch/i)],
    ['https', 'How does HTTPS keep a connection secure?', has(/certificate/i)],
  ],
};
export const DOUBT = /\b(wait|actually|hmm+|hold on|scratch that|on second thought|reconsider|re-?check|re-?examine|double[- ]check|let me (?:check|verify|re\w+|think again)|alternatively|or (?:maybe|perhaps))\b/gi;

// What a tool would have said.
const page = (title, url, lines) => `{"status":"ok","url":"${url}","title":"${title}"}\n\n${lines.join('\n')}`;
function answer(name, a) {
  if (/calendar_events/.test(name)) return JSON.stringify({ items: [{ title: 'Haircut', start: '2026-12-24 14:30', end: '2026-12-24 15:00' }, { title: 'Dentist', start: '2026-12-25 10:00', end: '2026-12-25 11:30' }, { title: 'Call with Lucia', start: '2026-12-25 11:00', end: '2026-12-25 11:45' }, { title: 'Chess club', start: '2026-12-25 17:00', end: '2026-12-25 18:30' }] });
  if (/mail_search/.test(name)) return JSON.stringify({ items: [{ id: 'g1', from: 'Steam', subject: 'Winter sale has begun', preview: 'Up to 80 % off', date: '2026-12-24 11:02' }, { id: 'g2', from: 'Ortega Inmobiliaria', subject: 'Lease contract: we need your answer today', preview: 'Please confirm before 18:00 today or the flat goes to the next person.', date: '2026-12-24 09:40' }, { id: 'g3', from: 'Library', subject: 'Your book is due on 7 January', preview: 'You can extend it once.', date: '2026-12-24 08:15' }] });
  if (/mail_read/.test(name)) return JSON.stringify({ items: [{ id: 'g2', from: 'Ortega Inmobiliaria', text: 'Please confirm before 18:00 today that you take the flat, or it goes to the next person.' }] });
  if (name === 'temperatures' || name === 'gpu_usage') return JSON.stringify({ gpu_c: 91, gpu_hotspot_c: 104, cpu_c: 62, gpu_load_percent: 97 });
  if (name === 'disk_usage') return JSON.stringify({ drives: [{ name: 'C:', total_gb: 953, free_gb: 71 }] });
  if (name === 'get_volume') return '{"percent":35,"muted":false}';
  if (name === 'open_app' && /note/i.test(JSON.stringify(a))) return { fail: 'open_app failed: no app called "notes" is on the list. Known apps: spotify, chrome, code, explorer, calculator.' };
  if (/budget-final/i.test(JSON.stringify(a))) return { fail: `${name} failed: budget-final.xlsx was not found.` };
  if (/^browser_/.test(name)) {
    const u = String(a.url ?? '');
    if (/kettles/.test(u)) return page('Kettles', u, ['heading Kettles', 'link "Aria kettle" [e1] 24.90 euros, delivery 5.00', 'link "Borea kettle" [e2] 27.50 euros, free delivery', 'link "Celta kettle" [e3] 22.00 euros, delivery 6.50']);
    if (/lemonde/.test(u)) return page('Le Monde.fr', u, ['heading À la une', 'link "Le réveillon sous la pluie" [e1]']);
    return page('YouTube', u || 'https://www.youtube.com/watch?v=abc', ['searchbox "Search" [e1]', 'link "Christmas Fireplace 10 hours, crackling" [e2] 12M views', 'link "Villancicos clásicos en español, 2 horas" [e3] 8M views', 'link "Cozy fire and snow 4K" [e4] 3M views']);
  }
  return JSON.stringify({ done: true, ...(typeof a === 'object' ? a : {}) });
}

const ps = () => new Promise((ok) => execFile(LMS, ['ps', '--json'], { windowsHide: true }, (e, out) => { try { ok(JSON.parse(out).find((m) => m.identifier === KEY) ?? null); } catch { ok(null); } }));
// someone else is being answered: wait until the model has been quiet for a few seconds
async function idle() {
  for (let quiet = 0; quiet < 2;) {
    const m = await ps();
    if (!m) throw new Error('the model is not loaded: stopped, nothing is loaded for a test');
    quiet = m.status === 'idle' && !m.queued ? quiet + 1 : 0;
    if (!quiet) { console.log(`waiting: ${m.status}, queued ${m.queued}`); await sleep(8000); } else await sleep(300);
  }
}
// the client may read the model list and chat; anything that would load, unload or change a model is refused
const real = globalThis.fetch;
let seed = 1;
globalThis.fetch = (url, init) => {
  if (!String(url).includes(':1234')) return real(url, init);
  if ((init?.method ?? 'GET') === 'GET') return real(url, init);
  if (!String(url).endsWith('/chat/completions')) throw new Error(`refused: ${url}`);
  return real(url, { ...init, body: JSON.stringify({ ...JSON.parse(init.body), seed }) });
};

async function main() {
  const out = arg('--out');
  const until = Date.now() + Number(arg('--minutes', 8)) * 60_000;
  const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => { const j = JSON.parse(l); return `${j.set}/${j.id}/${j.seed}`; }) : []);
  const [{ makeRig }, { createPromptBuilder }, { createOrchestrator }, { createMemory, registerMemoryTools }, { registerBrowserTools }, { registerTaskList }, { registerTimeTools }, { registerGoogleTools }, { registerAccountWrites }, { loadConfig }] = await Promise.all(['tests/rig.js', 'server/core/prompt-builder.js', 'server/core/orchestrator.js', 'server/core/memory.js', 'server/core/browser-tools.js', 'server/core/task-list.js', 'server/core/reminders.js', 'server/core/google-tools.js', 'server/core/account-writes.js', 'server/core/config.js'].map(load));
  const models = loadConfig().models;
  const rig = await makeRig({ edit: (f) => { f['scripts.json'].scripts = []; f['models.json'] = structuredClone(models); } });
  try {
    rig.pc.facts.workspace_dir = 'C:\\Users\\alex\\Projects'; rig.pc.facts.home = 'C:\\Users\\alex'; rig.pc.facts.user = 'alex'; rig.pc.facts.hostname = 'desk';
    rig.llm.applyProfile(KEY, {});
    const memory = createMemory({ dataDir: rig.cfg.dataDir });
    memory.setProfileText(PROFILE);
    NOTES.forEach((n) => memory.add(n));
    registerMemoryTools(rig.router, { memory });
    registerTaskList(rig.router);
    registerTimeTools(rig.router, { reminders: { list: () => [] }, timezone: rig.cfg.schedules.timezone });
    registerBrowserTools(rig.router, { notify() {} });
    const accounts = { connected: () => [{ email: 'alex@example.com', name: 'Alex', can: ['mail', 'calendar', 'files'] }] };
    registerGoogleTools(rig.router, { accounts });
    registerAccountWrites(rig.router, { timezone: rig.cfg.schedules.timezone, services: { google: { accounts, clientFor: () => null, mail: {}, calendar: {}, files: {} } } });
    const prompts = createPromptBuilder({ prompts: rig.cfg.prompts, machines: rig.cfg.machines.machines, timezone: rig.cfg.schedules.timezone, getInfo: (id) => rig.router.info(id), notes: memory.prompt });
    let run = null; // the message being measured
    const router = { ...rig.router, async invoke(c, ctx) { run.tools.push(`${c.name} ${JSON.stringify(c.args)}`); if (c.name === 'list_action_categories') return rig.router.invoke(c, ctx); const a = answer(c.name, c.args); return a.fail ? { ok: false, error: a.fail, content: `[PC] ${a.fail}`, data: null } : { ok: true, content: `[PC] ${a}`, data: {} }; } };
    const llm = { ...rig.llm, async chat(o) {
      const t0 = Date.now();
      const step = { think: o.think ?? true, readMs: null, thinkMs: 0, tokens: 0 };
      let thinking = null;
      const r = await rig.llm.chat({ ...o, onDelta: (d) => { if (d.reasoning || d.content || d.phase === 'writing') step.readMs ??= Date.now() - t0; if (d.reasoning) thinking ??= Date.now(); if ((d.content || d.phase === 'writing')) { run.firstMs ??= Date.now() - run.t0; if (thinking) { step.thinkMs = Date.now() - thinking; thinking = null; } } o.onDelta?.(d); } });
      step.cut = r.reasoning.includes('[Thinking cut off');
      step.tokens = step.cut ? Math.round(r.reasoning.length / 3.9) : r.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
      step.prompt = r.usage?.prompt_tokens;
      run.steps.push(step); run.reasoning.push(r.reasoning);
      return r;
    } };
    const orchestrator = createOrchestrator({ llm, queue: rig.queue, router, prompts, conversations: rig.conversations, targetState: rig.target, bus: rig.bus, models: rig.cfg.models, now: () => NOW });
    let n = 0;
    const ask = async (text, { convId = `b${n += 1}`, voiceMode = false } = {}) => {
      const old = !fs.existsSync(path.join(ROOT, 'shared', 'think-need.js')); // before 24 December the voice sent "low, no thinking" itself
      for (;;) {
        await idle();
        let yielded = false;
        const id = convId;
        run = { t0: Date.now(), firstMs: null, steps: [], tools: [], reasoning: [] };
        const watch = setInterval(async () => { if ((await ps())?.queued) { yielded = true; orchestrator.abort(id); } }, 1500);
        try {
          const r = await orchestrator.runTurn({ convId: id, text, voiceMode, ...(voiceMode && old ? { effort: 'low', think: false } : { effort: 'medium' }) });
          if (yielded) { console.log('gave way to a waiting request'); convId = `b${n += 1}`; continue; }
          if (!r.ok) throw new Error(r.error);
          return { ...run, t0: undefined, totalMs: Date.now() - run.t0, content: r.text };
        } finally { clearInterval(watch); }
      }
    };
    const save = (row) => { fs.appendFileSync(out, `${JSON.stringify(row)}\n`); };
    for (const s of arg('--seeds', '1').split(',').map(Number)) for (const set of arg('--set', 'daily').split(',')) {
      seed = s;
      if (set === 'second') { // the second message of a chat, after one that was thought about and one that was not
        for (const [id, first, second] of [['none-none', 'who painted Guernica?', 'who wrote Don Quixote?'], ['think-think', 'What is 47 times 86?', 'What is 46 times 87?'], ['none-think', 'who painted Guernica?', 'What is 46 times 87?'], ['think-none', 'What is 47 times 86?', 'who wrote Don Quixote?']]) {
          if (done.has(`${set}/${id}/${s}`)) continue;
          if (Date.now() > until) { console.log('time is up for this piece'); return; }
          const convId = `s${s}-${id}`;
          const a = await ask(first, { convId }); const b = await ask(second, { convId });
          save({ set, id, seed: s, first: a.steps[0], second: b.steps[0], content: b.content });
          console.log(set, id, 'first', a.steps[0].readMs, 'second', b.steps[0].readMs, 'ms to the first token');
        }
        continue;
      }
      for (const [id, q, check] of SETS[set]) {
        if (arg('--only') && !arg('--only').split(',').includes(id)) continue;
        if (done.has(`${set}/${id}/${s}`)) continue;
        if (Date.now() > until) { console.log('time is up for this piece'); return; }
        const r = await ask(q, { voiceMode: set === 'spoken' });
        const text = r.reasoning.join('\n---\n');
        const row = { set, id, seed: s, ok: !!check(r), tokens: r.steps.reduce((x, y) => x + y.tokens, 0), thinkMs: r.steps.reduce((x, y) => x + y.thinkMs, 0), firstMs: r.firstMs, totalMs: r.totalMs, doubts: (text.match(DOUBT) ?? []).length, cut: r.steps.some((x) => x.cut), q, ...r, reasoning: text };
        save(row);
        console.log([set, id, s, row.ok ? 'ok' : 'WRONG', `${row.tokens} tok`, `${row.thinkMs} ms thinking`, `first ${row.firstMs}`, `all ${row.totalMs}`, `steps ${row.steps.length}`, row.cut ? 'CUT' : '', row.ok ? '' : `| ${row.tools.join('; ').slice(0, 200)} | ${row.content.slice(0, 200)}`].join('  '));
      }
    }
  } finally { await rig.close(); }
}
main().then(() => process.exit(0), (e) => { console.error(e.stack); process.exit(1); });
