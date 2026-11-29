// Live progress page for the Bonsai / Qwen benchmark: node scripts/bench-progress.mjs  ->  http://127.0.0.1:7499
// Reads docs/bench-bonsai-2026-11-29/progress.json ({ updated, phases: [{ name, status, done, total, file?, note? }] }).
// A phase with `file` counts its done items from the lines in that file (the sweeps write one JSON line per variant or step).
// Also shows the newest lines of every *.jsonl result file in that folder. Local only, read only.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from '../server/core/config.js';

const DIR = path.join(ROOT, 'docs', 'bench-bonsai-2026-11-29');
const lines = (f) => { try { return fs.readFileSync(path.join(DIR, f), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const state = () => {
  let p = { phases: [] };
  try { p = JSON.parse(fs.readFileSync(path.join(DIR, 'progress.json'), 'utf8')); } catch { /* not written yet */ }
  for (const ph of p.phases) if (ph.file) ph.done = lines(ph.file).length;
  const recent = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith('.jsonl')).flatMap((f) => lines(f).slice(-3).map((l) => `${f}: ${l.slice(0, 220)}`)) : [];
  return { ...p, recent, now: new Date().toISOString() };
};

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Benchmark progress</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--text:#14181f;--mute:#5b6573;--line:#dde1e7;--accent:#1f6feb;--ok:#2a7d46;--track:#e6e9ee}
@media (prefers-color-scheme:dark){:root{--bg:#0e1116;--card:#171b22;--text:#e8ebf0;--mute:#9aa4b2;--line:#262c36;--accent:#5b9dff;--ok:#56b878;--track:#262c36}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 system-ui,Segoe UI,sans-serif;padding:24px 16px}
main{max-width:760px;margin:0 auto}h1{font-size:20px;margin:0 0 4px}.sub{color:var(--mute);font-size:12px;margin:0 0 24px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:16px}
.row{display:flex;justify-content:space-between;gap:16px;font-size:13px;margin-bottom:8px}.name{font-weight:600}.cnt{color:var(--mute);font-variant-numeric:tabular-nums;white-space:nowrap}
.bar{height:8px;background:var(--track);border-radius:4px;overflow:hidden}.bar>i{display:block;height:100%;background:var(--accent);border-radius:4px;transition:width .2s ease-out}
.done .bar>i{background:var(--ok)}.note{color:var(--mute);font-size:12px;margin-top:8px}
.total .bar{height:12px}pre{margin:0;font:11px/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-all;color:var(--mute)}
@media (prefers-reduced-motion:reduce){.bar>i{transition:none}}
</style></head><body><main>
<h1>Bonsai and Qwen benchmark</h1><p class="sub" id="sub">Waiting for data</p>
<div class="card total" id="total"></div><div id="phases"></div>
<div class="card"><div class="name" style="margin-bottom:8px;font-size:13px">Latest results</div><pre id="recent"></pre></div></main>
<script>
const bar=(d,t,c)=>'<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="'+t+'" aria-valuenow="'+d+'"><i style="width:'+(t?Math.min(100,100*d/t):0)+'%"></i></div>';
const esc=(s)=>String(s).replace(/[&<>]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
async function tick(){try{const s=await (await fetch('/state')).json();const ph=s.phases||[];
const D=ph.reduce((a,p)=>a+Math.min(p.done||0,p.total||0),0),T=ph.reduce((a,p)=>a+(p.total||0),0);
document.getElementById('total').innerHTML='<div class="row"><span class="name">Overall</span><span class="cnt">'+D+' / '+T+' steps ('+(T?Math.round(100*D/T):0)+'%)</span></div>'+bar(D,T);
document.getElementById('phases').innerHTML=ph.map((p)=>'<div class="card '+(p.status==='done'?'done':'')+'"><div class="row"><span class="name">'+esc(p.name)+'</span><span class="cnt">'+esc(p.status||'')+' · '+(p.done||0)+' / '+(p.total||0)+'</span></div>'+bar(p.done||0,p.total||0)+(p.note?'<div class="note">'+esc(p.note)+'</div>':'')+'</div>').join('');
document.getElementById('recent').textContent=(s.recent||[]).join('\\n')||'none yet';
document.getElementById('sub').textContent='Updated '+new Date(s.now).toLocaleTimeString()+(s.updated?' · plan edited '+s.updated:'');}catch(e){document.getElementById('sub').textContent='Server not reachable';}}
tick();setInterval(tick,3000);
</script></body></html>`;

http.createServer((req, res) => {
  if (req.url === '/state') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(state())); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE);
}).listen(7499, '127.0.0.1', () => console.log('http://127.0.0.1:7499'));
