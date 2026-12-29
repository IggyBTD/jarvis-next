// The helper program behind computer use (JarvisDesktop.cs): built on this computer from the .cs files in agent/desktop, with the compiler Windows
// brings along, started when it is first needed, and spoken to in lines of JSON. It ends with the agent (its input closes).
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { childEnv } from '../../shared/child-env.js';

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'desktop');
/** The C# files of the helper, in a fixed order */
export const sources = (dir = SOURCE) => fs.readdirSync(dir).filter((f) => f.endsWith('.cs')).sort().map((f) => path.join(dir, f));
const BUILD = "$ErrorActionPreference='Stop'; Add-Type -Path ($env:JARVIS_A_source -split '\|') -OutputAssembly $env:JARVIS_A_out -OutputType WindowsApplication -IgnoreWarnings -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Windows.Forms, System.Drawing, System.Web.Extensions; 'built'";

// The program for this very source; an older one is taken away
export async function build({ dataDir, runProgram, source = sources() }) {
  const dir = path.join(dataDir, 'desktop'), out = path.join(dir, `jarvis-desktop-${crypto.createHash('sha256').update(source.map((f) => fs.readFileSync(f, 'utf8')).join('\n')).digest('hex').slice(0, 16)}.exe`);
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) { try { fs.rmSync(path.join(dir, f)); } catch { /* still running: next time */ } }
  const r = await runProgram({ file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', BUILD], env: { JARVIS_A_source: source.join('|'), JARVIS_A_out: out }, timeoutMs: 60_000 });
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error(`the helper for using programs could not be built: ${(r.stderr || r.stdout || 'no answer').trim().slice(0, 300)}`);
  return out;
}

/** start: () => a child process with stdin and stdout. Events: what the helper sends ('stopped', 'answer', 'hotkey', 'chosen'), and 'ended' when it ended by itself. */
export function createHelper({ dataDir, runProgram, start = null }) {
  const events = new EventEmitter(), waiting = new Map();
  let child = null, starting = null, n = 0;
  const fail = (why) => { child = null; for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error(why)); } waiting.clear(); };
  async function open() {
    const c = start ? await start() : spawn(await build({ dataDir, runProgram }), [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: childEnv(process.env, {}) });
    await new Promise((resolve, reject) => {
      const late = setTimeout(() => { c.kill(); reject(new Error('the helper for using programs did not start')); }, 15_000);
      c.once('error', (e) => { clearTimeout(late); reject(new Error(`the helper for using programs did not start: ${e.message}`)); });
      c.once('exit', () => { clearTimeout(late); reject(new Error('the helper for using programs ended at once')); if (child === c) fail('the helper for using programs ended: try again'); if (!c.quit) events.emit('ended'); }); // pointing.js starts it again
      c.stdin.on('error', () => {}); // it went away: 'exit' says so
      readline.createInterface({ input: c.stdout }).on('line', (l) => {
        let m; try { m = JSON.parse(l); } catch { return; }
        if (m.event === 'ready') { clearTimeout(late); resolve(); } else if (m.event) events.emit(m.event, m);
        const w = waiting.get(m.id); if (!w) return;
        waiting.delete(m.id); clearTimeout(w.timer); if (m.ok) w.resolve(m.data); else w.reject(new Error(m.error));
      });
    });
    child = c;
  }
  return {
    events,
    async ask(body, { timeoutMs = 40_000 } = {}) {
      if (!child) await (starting ??= open().finally(() => { starting = null; }));
      const id = ++n;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(id); child?.kill(); fail('that program did not answer in time'); reject(new Error('that program did not answer in time')); }, timeoutMs); // hung in another program: a new one is started next time
        waiting.set(id, { resolve, reject, timer });
        child.stdin.write(`${JSON.stringify({ id, ...body })}\n`);
      });
    },
    running: () => !!child,
    stop() { const c = child; child = null; if (c) c.quit = true; c?.stdin.end(); },
  };
}
