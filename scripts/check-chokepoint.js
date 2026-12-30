// Static check of the one rule that matters: every tool call goes tool-router -> policy -> gate -> audit -> agent.
//   1. Only server/core/tool-router.js may import agent-client.js, and only the files listed below use an agent's port.
//   2. Only server/core/llm-client.js may use the model backend address (nothing else calls the model).
//   3. No string-built commands anywhere: no exec/execSync/eval/Function, no shell option of any kind.
//   4. child_process is imported only by the agent's run helper, the sidecar managers and the two launchers; the server never imports it.
//   5. capabilities() (raw sidecar and system-action handles) is private to server/core/tool-router.js: no other file may call it, take it
//      as a value or pull it out of the router. The rest of the server uses the router's narrow calls or router.invoke.
//   6. The server's signing key (F4-1) is opened only by the server and scripts/gen-tokens.js, so nothing on an agent's side signs.
// It reads code lines whole (a line that is only a comment is skipped), so code after a string that holds "//" is still read.
// Name helpers runProgram, never exec: the scanner looks for the word.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../shared/util.js';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'data', 'tests', 'bench-jarvis']);
// Developer tools in scripts/ that are not part of the running system (icons, benchmarks, probes, a dev-server killer): not scanned.
const DEV_TOOL = /^scripts\/(bench-|build-icons|finalise-icons|versions|make-icon|make-shortcut|gen-actions|audit-css|contrast|measure-ui|phone-preview|probe-|launch-old)/;
const CHILD_PROCESS_OK = (r) => r === 'agent/registry/common.js' || r.startsWith('agent/sidecars/') || r.startsWith('sidecars/browser-guard/') || r === 'scripts/launch-app.js' || r === 'scripts/open-mac.js';
const CAPABILITIES_OK = new Set(['server/core/tool-router.js']);
// .capabilities, ['capabilities'] and { capabilities } = router; not a plain read of a field below it (LM Studio's m.capabilities?.vision)
const CAPABILITIES = /\.\s*capabilities\b(?!\s*\??\.\s*vision\b)|\[\s*['"`]capabilities['"`]\s*\]|\{[^{}]*\bcapabilities\b[^{}]*\}\s*=(?!=)/;
const SERVER_KEY_OK = new Set(['shared/server-proof.js', 'server/index.js', 'scripts/gen-tokens.js']);
const MODEL_ADDRESS_OK = new Set(['server/core/llm-client.js', 'server/core/config-schemas.js']);

// the ways a file can load child_process: import, import(), require() and process.getBuiltinModule()
const LOADS_CHILD_PROCESS = /from\s+['"](node:)?child_process['"]|(?:require|import|getBuiltinModule)\(\s*['"`](node:)?child_process/;
// the files that may know where an agent listens: the one that reaches it, the agent itself, the config and the start and setup scripts
const AGENT_PORT_OK = new Set(['server/core/agent-client.js', 'server/core/config.js', 'server/core/config-schemas.js', 'agent/index.js', 'scripts/doctor.js', 'scripts/install.js', 'scripts/launch-app.js', 'scripts/start-services.js', 'scripts/pc-starter.js']);

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (/\.(js|mjs|cjs)$/.test(e.name)) yield full;
  }
}
const codeOf = (s) => s.split('\n').filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).join('\n');

export function scan(root) {
  const problems = [];
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  for (const top of ['server', 'agent', 'shared', 'sidecars/browser-guard', 'scripts']) {
    const dir = path.join(root, top);
    if (!fs.existsSync(dir)) continue;
    for (const file of walk(dir)) {
      const r = rel(file);
      if (DEV_TOOL.test(r) || r === 'scripts/check-chokepoint.js') continue; // the check itself is made of the patterns
      const text = codeOf(fs.readFileSync(file, 'utf8'));
      const add = (msg) => problems.push(`${r}: ${msg}`);
      if (/from\s+['"][^'"]*agent-client(\.js)?['"]|import\(\s*['"][^'"]*agent-client/.test(text) && r !== 'server/core/tool-router.js') add('imports agent-client; only tool-router may reach an agent');
      if (/\bbaseUrl\b/.test(text) && !MODEL_ADDRESS_OK.has(r)) add('uses the model backend address; only llm-client may call the model');
      if (/(?<![.\w$])(exec|execSync|eval)\s*\(|\bFunction\s*\(|\bshell\s*:\s*(true|['"`])|[{,]\s*shell\s*[,}]/.test(text)) add('string-built command, eval or a shell option (use runProgram with an argument array)');
      // a file that has child_process may not call its exec or execSync either, as a method (R1-6: the rule above lets x.exec( pass)
      if (LOADS_CHILD_PROCESS.test(text) && /\.\s*(exec|execSync)\s*\(|\[\s*['"`](exec|execSync)['"`]\s*\]/.test(text)) add('calls exec or execSync of child_process (use runProgram with an argument array)');
      if (LOADS_CHILD_PROCESS.test(text) && !CHILD_PROCESS_OK(r)) add('imports child_process outside the agent run helper, the sidecar managers and the launchers');
      if (/\bagentPort\b/.test(text) && !AGENT_PORT_OK.has(r)) add('uses an agent\'s port; only agent-client may reach an agent');
      if (CAPABILITIES.test(text) && !CAPABILITIES_OK.has(r)) add('uses the raw capabilities() of the router; go through router.invoke (policy, gate, audit) or add a narrow, audited call to tool-router.js');
      if (/\b(ensureServerKey|privateKeyPath)\b|server-key\.pem/.test(text) && !SERVER_KEY_OK.has(r)) add('opens the server\'s signing key; only the server and gen-tokens may');
    }
  }
  return problems;
}

if (isMain(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const problems = scan(root);
  if (problems.length) { console.error(`chokepoint check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`); process.exit(1); }
  console.log('chokepoint check passed');
}
