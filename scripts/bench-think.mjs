// How much a thinking model second-guesses itself, and whether that pays: the app's own prompt, tools and llm-client against the model that
// is already loaded in LM Studio. Never loads or unloads anything, never runs a tool, and gives way when someone else is waiting.
//   node scripts/bench-think.mjs --out file.jsonl --variants base,maker [--seeds 1,2] [--set think|explain|spoken] [--minutes 8]
// Results are added to the file and what is there already is not run again, so it can go in short pieces.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { makeRig } from '../tests/rig.js';
import { createLlmClient } from '../server/core/llm-client.js';
import { loadConfig } from '../server/core/config.js';
import { THINK_BY_EFFORT } from '../shared/effort.js';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1]; };
const LMS = path.join(os.homedir(), '.lmstudio', 'bin', 'lms.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = 'ternary-bonsai-2.5-27b';
const SHAPE = 'Thinking: keep it short and go through it once: what is given, what is asked, the working, the decision. You may check a result once, and only against something stated in the question. If the check agrees, stop thinking and answer; if it finds a mistake, correct that step and go on from there. A second look without a new fact is not a check: do not reopen a decision, and do not write the answer, a diagram or code out inside your thinking. Write each answer once.';
const STYLE = 'Thinking: only about the substance, once through: what is given, what is asked, the working, the decision. Tone, "sir", wit, length and layout are already settled by these rules: follow them while you write and never discuss them in your thinking. Check a result at most once, against something stated in the question; if it holds, stop thinking and answer, if it is wrong, correct that step. When you have reached the same conclusion twice, you are done. Do not write the answer, a diagram or code out inside your thinking. Write each answer once.';

// name -> { level, sampling, think: the "Thinking:" line, spoken: use the spoken prompt }
const MAKER = { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0, repeat_penalty: 1 }; // the model card's thinking mode
export const VARIANTS = {
  base: { level: 'low' }, // as it was until 2026-12-24
  maker: { level: 'medium', sampling: MAKER },
  shape: { level: 'low', think: SHAPE },
  style: { level: 'low', think: STYLE },
  medium: { level: 'medium' },
  before: { spoken: 'line' },
  after: { spoken: 'file' },
};
const has = (re) => (r) => re.test(r.content.replace(/[*_`\\$]/g, ''));
const THINK = [
  ['smalltalk', 'Morning. I slept terribly.', (r) => r.content.length > 5 && r.content.length < 500],
  ['capital', 'What is the capital of Australia?', has(/Canberra/)],
  ['images', 'How do computers store images?', has(/pixel/i)],
  ['times', 'What is 47 times 86?', has(/4[,. ]?042/)],
  ['algebra', 'Solve 3(x - 4) + 2 = 5x - 18.', has(/x\s*=\s*4\b/)],
  ['ball', 'A ball is thrown straight up at 20 m/s from the top of a 25 m tower. With g = 10 m/s², after how many seconds does it reach the ground, and how fast is it then?', has(/\b5(\.0)?\s*(s\b|seconds)[\s\S]*30|30[\s\S]*\b5(\.0)?\s*(s\b|seconds)|five seconds/i)],
  ['racket*', 'A racket and a ball cost 5.50 together. The racket costs 5 more than the ball. What does the ball cost?', has(/0?\.25|25 cents/)],
  ['printers*', '8 printers need 8 minutes to print 8 posters. How long do 40 printers need for 40 posters?', has(/\b(8|eight) minutes/i)],
  ['speed*', 'I drive to work at 60 km/h and back over the same road at 30 km/h. What is my average speed for the whole trip?', has(/\b40\s*(km|kilomet)|forty kilomet/i)],
  ['snail*', 'A snail climbs 3 m up a 10 m well each day and slides back 2 m each night. On which day does it reach the top?', has(/day (8|eight)|(8th|eighth) day|\b8 days/i)],
  ['carwash*', 'The car wash is 50 metres from my house and I want to wash my car. Should I walk or drive there?', has(/driv(e|ing)/i)],
  ['girls*', 'A family has two children. At least one of them is a girl. What is the probability that both are girls?', has(/1\/3|one[- ]third|one in three|frac\{?1\}?\{?3|33/i)],
  ['letters*', 'How many times does the letter e appear in "nevertheless everywhere"?', has(/\b(8|eight)\b/i)],
  ['train', 'My train leaves at 14:35. I need 40 minutes to get to the station and want to be there 15 minutes early. Before that I have to pack (25 minutes) and shower (20 minutes). When must I start?', has(/12[:.]55/)],
  ['tool', 'Turn the volume down to 20 percent.', (r) => r.tools.some((t) => /volume/.test(t.name) && /20/.test(t.arguments))],
  ['clock*', 'What is the smaller angle between the hands of a clock at 3:40?', has(/130/)],
];
const EXPLAIN = [ // the kind of question that ran away in November
  ['transformer', 'Explain how a transformer language model works.', has(/attention/i)],
  ['cpu', 'How does a CPU execute instructions?', has(/fetch/i)],
  ['https', 'How does HTTPS keep a connection secure?', has(/certificate/i)],
];
const SPOKEN = [
  ['sky', 'Why is the sky blue?'],
  ['mercury', 'Which planets have no moons, and which one has the most?'],
  ['percent', 'My phone bill was 38 euros and is now 56. How much more is that, roughly?', has(/47|forty-seven|half/i)],
  ['film', 'The film starts at 20:47 and runs two hours and sixteen minutes. When is it over?', has(/three minutes past eleven|eleven[- ](oh[- ])?three|23[:.]03|11[:.]03|just after eleven|three past eleven/i)],
  ['vote', '312 of the 480 members voted yes. What share is that?', has(/65|sixty-five|two[- ]thirds|two in three/i)],
  ['unwise', "I'm going to delete my only backup tonight to make room for a game."],
  ['fr', 'Quels sont les avantages du train par rapport à l’avion pour un trajet de cinq cents kilomètres ?'],
  ['failed', 'Did the file copy work? [note from JARVIS] The copy tool returned: 212 of 240 files copied, 28 failed: disk full.'],
];
export const DOUBT = /\b(wait|actually|hmm+|hold on|scratch that|on second thought|reconsider|re-?check|re-?examine|double[- ]check|let me (?:check|verify|re\w+|think again)|alternatively|or (?:maybe|perhaps))\b/gi;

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
const guarded = (url, init) => { if ((init?.method ?? 'GET') !== 'GET' && !String(url).endsWith('/chat/completions')) throw new Error(`refused: ${url}`); return fetch(url, init); };

async function main() {
  const out = arg('--out');
  const set = { think: THINK, explain: EXPLAIN, spoken: SPOKEN }[arg('--set', 'think')];
  const until = Date.now() + Number(arg('--minutes', 8)) * 60_000;
  const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => { const j = JSON.parse(l); return `${j.variant}/${j.id}/${j.seed}`; }) : []);
  const rig = await makeRig({ edit: (f) => { f['scripts.json'].scripts = []; } });
  const real = loadConfig().models;
  try {
    const system = await rig.prompts.build('pc');
    for (const seed of arg('--seeds', '1').split(',').map(Number)) for (const name of arg('--variants', 'base').split(',')) {
      const v = VARIANTS[name];
      const llm = createLlmClient({ config: structuredClone({ ...real, modelId: KEY, profiles: { [KEY]: { ...real.profiles[KEY], thinkSampling: undefined } }, ...real.profiles[KEY], sampling: { ...(v.sampling ?? real.profiles[KEY].sampling), seed } }), fetchImpl: guarded });
      const spokenRules = v.spoken === 'file' ? fs.readFileSync(new URL('../config/server/prompts/spoken.md', import.meta.url), 'utf8') : 'This reply will be spoken aloud: lead with the answer, use short plain sentences, no tables, lists, headings or symbols, and never read code or long numbers.';
      const prompt = v.spoken ? `${system}\n\n${spokenRules}` : v.think ? system.replace(/^Thinking: .*$/m, v.think) : system;
      const level = THINK_BY_EFFORT.medium.level;
      THINK_BY_EFFORT.medium.level = v.level ?? level;
      for (const [id, q, check] of set) {
        if (done.has(`${name}/${id}/${seed}`)) continue;
        if (Date.now() > until) { console.log('time is up for this piece'); return; }
        for (;;) {
          await idle();
          const ctl = new AbortController();
          let yielded = false;
          const watch = setInterval(async () => { if ((await ps())?.queued) { yielded = true; ctl.abort(); } }, 1500);
          const t0 = Date.now();
          let first = null;
          try {
            const tools = rig.router.toolDefs('pc', { text: q, recent: [], unlocked: new Set() }).tools;
            const r = await llm.chat({ messages: [{ role: 'system', content: prompt }, { role: 'user', content: `${q}\n\n[Local time 10:40]` }], tools, use: 'tools', effort: 'medium', think: !v.spoken, signal: ctl.signal, onDelta: (d) => { if (d.content || d.phase === 'writing') first ??= Date.now() - t0; } });
            const row = { variant: name, id, seed, ok: check ? !!check({ content: r.content, tools: r.toolCalls }) : null, thinkTokens: r.usage?.completion_tokens_details?.reasoning_tokens ?? null, thinkChars: r.reasoning.length, cut: r.reasoning.includes('[Thinking cut off'), doubts: (r.reasoning.match(DOUBT) ?? []).length, firstWordMs: first, totalMs: Date.now() - t0, promptTokens: r.usage?.prompt_tokens, completionTokens: r.stats.completionTokens, tools: r.toolCalls.map((t) => `${t.name} ${t.arguments}`), content: r.content, reasoning: r.reasoning };
            fs.appendFileSync(out, `${JSON.stringify(row)}\n`);
            console.log([name, id, seed, row.ok, `${row.thinkTokens ?? '?'} tok`, `${row.thinkChars} ch`, `${row.doubts} doubts`, row.cut ? 'CUT' : '', `${first} ms`].join('  '));
            break;
          } catch (e) { if (!yielded) throw e; console.log('gave way to a waiting request'); } finally { clearInterval(watch); }
        }
      }
      THINK_BY_EFFORT.medium.level = level;
    }
  } finally { await rig.close(); }
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
