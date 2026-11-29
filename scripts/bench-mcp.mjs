// MCP benchmark: the real OpenCode CLI uses a fake calendar and mailbox (scripts/mcp-sandbox/server.mjs) through MCP, against the model in LM Studio.
//   node scripts/bench-mcp.mjs --variants qwen-eq,bonsai-eq [--reps 3] [--ctx 49152] [--timeout 300] [--write name]
// Score per run = checks passed / total (bench-mcp-tasks.mjs), graded on the final state of the fake account. One line per run goes to docs/bench-bonsai-2026-11-29/mcp.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../server/core/config.js';
import { runTask, loadVariant, startProxy } from './bench-agent.js';
import { MCP_TASKS } from './bench-mcp-tasks.mjs';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mcp-sandbox', 'server.mjs');
const OUT = path.join(ROOT, 'docs', 'bench-bonsai-2026-11-29');

export const adapt = (t) => ({
  id: t.id, prompt: t.prompt, files: { 'state.json': JSON.stringify(t.state(), null, 2) },
  mcp: (dir) => ({ sandbox: { type: 'local', command: [process.execPath, SERVER], environment: { SANDBOX_STATE: path.join(dir, 'state.json') }, enabled: true } }),
  grade: (dir) => {
    const checks = t.grade(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')));
    let calls = []; try { calls = fs.readFileSync(path.join(dir, 'state.json.calls'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { /* the model made no tool call */ }
    return { passed: checks.filter((c) => c[1]).length, total: checks.length, failed: checks.filter((c) => !c[1]).map((c) => c[0]), mcpCalls: calls.length, mcpErrors: calls.filter((c) => c.error).length, tools: [...new Set(calls.map((c) => c.tool))] };
  },
});

const arg = (n, d) => { const i = process.argv.indexOf(n); return i === -1 ? d : process.argv[i + 1]; };
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const names = arg('--variants', 'qwen-eq,bonsai-eq').split(',');
  const reps = Number(arg('--reps', 3));
  const ctx = Number(arg('--ctx', 49152));
  const timeoutSec = Number(arg('--timeout', 300));
  const server = await startProxy();
  const rows = [];
  for (const name of names) {
    console.log(`\n== ${name}: loading`);
    const hit = await loadVariant(name, ctx);
    if (!hit) { console.log(`  ${name}: not loaded, skipped`); continue; }
    console.log(`  loaded ${hit.id} ${hit.quantization} context ${hit.loaded_context_length}`);
    const runs = [];
    for (let r = 1; r <= reps; r++) for (const t of MCP_TASKS) {
      const x = await runTask(adapt(t), timeoutSec, ctx);
      runs.push(x);
      fs.appendFileSync(path.join(OUT, 'mcp.jsonl'), `${JSON.stringify({ variant: name, rep: r, task: x.task, passed: x.passed, total: x.total, failed: x.failed, sec: x.sec, requests: x.requests, mcpCalls: x.mcpCalls, mcpErrors: x.mcpErrors, tools: x.tools, timedOut: x.timedOut })}\n`);
      console.log(`  ${t.id} rep ${r}: ${x.passed}/${x.total} checks, ${x.sec} s, ${x.mcpCalls} MCP calls (${x.mcpErrors} errors)${x.failed.length ? `, failed: ${x.failed.join('; ')}` : ''}${x.timedOut ? ', TIMED OUT' : ''}`);
    }
    const mean = (k) => runs.reduce((s, x) => s + x[k], 0) / runs.length;
    rows.push({ name, score: 100 * runs.reduce((s, x) => s + x.passed / x.total, 0) / runs.length, perfect: runs.filter((x) => x.passed === x.total).length, runs: runs.length, sec: mean('sec'), calls: mean('mcpCalls'), errors: mean('mcpErrors'), timeouts: runs.filter((x) => x.timedOut).length, detail: runs });
  }
  server.close();
  const md = `# MCP benchmark (fake calendar and mailbox) ${new Date().toISOString().slice(0, 10)}\n\n| Variant | Mean score /100 | Tasks fully correct | Mean seconds | Mean MCP calls | Mean tool errors | Timeouts |\n|---|---|---|---|---|---|---|\n${rows.map((r) => `| ${r.name} | **${r.score.toFixed(1)}** | ${r.perfect}/${r.runs} | ${r.sec.toFixed(0)} | ${r.calls.toFixed(1)} | ${r.errors.toFixed(1)} | ${r.timeouts} |`).join('\n')}\n\nPer task:\n${rows.flatMap((r) => r.detail.map((x) => `- ${r.name}, ${x.task}: ${x.passed}/${x.total}, ${x.sec} s${x.failed.length ? `, failed: ${x.failed.join('; ')}` : ''}`)).join('\n')}\n`;
  console.log(`\n${md}`);
  const w = arg('--write', null);
  if (w) fs.writeFileSync(path.join(OUT, `mcp-${w}.md`), md);
}
