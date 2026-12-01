// Time-based progress page for whatever long job is running: node scripts/bench-progress.mjs  ->  http://127.0.0.1:7499
// The percentage is time, not tasks: each phase has an estimate in minutes; a finished phase counts all of it, a running phase counts the
// minutes spent so far (never more than 95 % of its estimate until it is marked done), a waiting phase counts nothing.
// State is data/progress.json: { title, phases: [{ name, estMin, startedAt?, doneAt?, note? }] } (git-ignored).
// Change it with: node scripts/bench-progress.mjs mark <phase number, from 1> start|done     (done also starts a phase that never started)
// or by editing the file. Local only, read only over HTTP.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from '../server/core/config.js';

const FILE = path.join(ROOT, 'data', 'progress.json');
const min = (a, b) => (b - a) / 60000;
const iso = (offsetMin = 0) => new Date(Date.now() + offsetMin * 60000).toISOString();

const SEED = () => ({
  title: 'Bonsai overthinking and speed review',
  phases: [
    { name: 'Reproduce the overthinking through the real server', estMin: 5, startedAt: iso(-8), doneAt: iso(-3), note: 'image question: about 9.8k thinking tokens, 125 s before the first word' },
    { name: 'Test causes on the image question (effort, sampling, diagrams rule, profile)', estMin: 20, startedAt: iso(0) },
    { name: 'Check the best variants on other questions', estMin: 10 },
    { name: 'Vision against non-vision: MTP and speed', estMin: 15 },
    { name: 'Write the findings and proposals', estMin: 8 },
  ],
});
const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; } };
const save = (p) => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, `${JSON.stringify(p, null, 2)}\n`); };

export function compute(p, now = Date.now()) {
  let credit = 0, total = 0;
  const phases = p.phases.map((ph) => {
    const start = ph.startedAt ? Date.parse(ph.startedAt) : null;
    const end = ph.doneAt ? Date.parse(ph.doneAt) : null;
    const status = end ? 'done' : start ? 'running' : 'waiting';
    const spent = end ? min(start ?? end, end) : start ? min(start, now) : 0;
    const got = status === 'done' ? ph.estMin : status === 'running' ? Math.min(spent, ph.estMin * 0.95) : 0;
    total += ph.estMin; credit += got;
    return { name: ph.name, note: ph.note ?? '', status, estMin: ph.estMin, spentMin: Number(spent.toFixed(1)), pct: Math.round((100 * got) / ph.estMin), over: status === 'running' && spent > ph.estMin };
  });
  return { title: p.title ?? 'Progress', pct: total ? Math.round((100 * credit) / total) : 0, leftMin: Math.max(0, Math.round(total - credit)), totalMin: total, phases, now: new Date(now).toISOString() };
}

if (process.argv[2] === 'mark') {
  const p = load();
  const i = Number(process.argv[3]) - 1;
  const what = process.argv[4];
  if (!p?.phases[i] || !['start', 'done'].includes(what)) { console.error('usage: mark <phase number from 1> start|done'); process.exit(1); }
  if (what === 'start') { p.phases[i].startedAt = iso(); delete p.phases[i].doneAt; } else { p.phases[i].startedAt ??= iso(); p.phases[i].doneAt = iso(); }
  save(p);
  console.log(`phase ${i + 1} ${what}`);
  process.exit(0);
}

if (!load()) save(SEED());

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Progress</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--text:#14181f;--mute:#5b6573;--line:#dde1e7;--accent:#1f6feb;--ok:#2a7d46;--warn:#b7791f;--track:#e6e9ee}
@media (prefers-color-scheme:dark){:root{--bg:#0e1116;--card:#171b22;--text:#e8ebf0;--mute:#9aa4b2;--line:#262c36;--accent:#5b9dff;--ok:#56b878;--warn:#e0a84a;--track:#262c36}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 system-ui,Segoe UI,sans-serif;padding:24px 16px}
main{max-width:520px;margin:0 auto}h1{font-size:14px;font-weight:500;color:var(--mute);margin:0 0 8px}
.big{font-size:64px;line-height:1;font-weight:600;font-variant-numeric:tabular-nums;margin:0 0 16px}
.bar{height:12px;background:var(--track);border-radius:6px;overflow:hidden}.bar>i{display:block;height:100%;background:var(--accent);border-radius:6px;transition:width .3s ease-out}
.left{color:var(--mute);margin:8px 0 24px}
.row{padding:12px 0;border-top:1px solid var(--line)}.top{display:flex;justify-content:space-between;gap:16px;font-size:13px}
.nm{min-width:0}.tm{color:var(--mute);white-space:nowrap;font-variant-numeric:tabular-nums}.sm{height:4px;background:var(--track);border-radius:2px;overflow:hidden;margin-top:8px}.sm>i{display:block;height:100%;background:var(--accent)}
.done .sm>i{background:var(--ok)}.done .nm{color:var(--mute)}.over .sm>i{background:var(--warn)}.note{color:var(--mute);font-size:12px;margin-top:4px}
@media (prefers-reduced-motion:reduce){.bar>i{transition:none}}
</style></head><body><main>
<h1 id="title">Progress</h1><div class="big" id="pct">0%</div>
<div class="bar" role="progressbar" aria-label="Overall progress by time" aria-valuemin="0" aria-valuemax="100" id="bar"><i id="fill" style="width:0"></i></div>
<div class="left" id="left"></div><div id="rows"></div></main>
<script>
const esc=(s)=>String(s).replace(/[&<>]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
async function tick(){try{const s=await (await fetch('/state')).json();
document.getElementById('title').textContent=s.title;document.getElementById('pct').textContent=s.pct+'%';
document.getElementById('bar').setAttribute('aria-valuenow',s.pct);document.getElementById('fill').style.width=s.pct+'%';
document.getElementById('left').textContent=s.pct>=100?'Finished':'About '+s.leftMin+' min left of an estimated '+s.totalMin+' min';
document.getElementById('rows').innerHTML=s.phases.map((p)=>'<div class="row '+(p.status==='done'?'done':'')+(p.over?' over':'')+'"><div class="top"><span class="nm">'+esc(p.name)+'</span><span class="tm">'+(p.status==='waiting'?'waiting':p.status==='done'?'done, '+p.spentMin+' min':p.spentMin+' of '+p.estMin+' min'+(p.over?' (over)':''))+'</span></div><div class="sm"><i style="width:'+p.pct+'%"></i></div>'+(p.note?'<div class="note">'+esc(p.note)+'</div>':'')+'</div>').join('');
}catch(e){document.getElementById('left').textContent='Server not reachable';}}
tick();setInterval(tick,2000);
</script></body></html>`;

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  http.createServer((req, res) => {
    if (req.url === '/state') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(compute(load() ?? SEED()))); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE);
  }).listen(7499, '127.0.0.1', () => console.log('http://127.0.0.1:7499'));
}
