// From the review of 2026-12-29 (docs/decisions.md, RV): every command of a Claude Code run is checked by JARVIS before it runs. The same with the
// real program: tests/real/claude-guard.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { refusal, guardSettings } from '../../agent/sidecars/claude-guard.js';
import { claudeArgs } from '../../shared/claude-args.js';

const policy = JSON.parse(fs.readFileSync(new URL('../../config/server/policy.json', import.meta.url), 'utf8')).opencode;
const PC = { os: 'win32', workspace: 'C:\\Users\\b\\work', protect: ['C:\\Users\\b\\Jarvis-Next', 'C:\\Users\\b\\.ssh'] };
const call = (command, cwd = PC.workspace) => ({ tool_name: 'Bash', cwd, tool_input: { command } });

test('what is T3 is refused with a reason; everything else is left to the mode', () => {
  for (const c of ['git -C . push --force', 'rm -f -r x', 'find . -delete', 'bash -c "git -C . push"', 'reg add HKCU\\x', 'node -e "1" ; cat /c/Users/b/Jarvis-Next/data/tokens/ui.token', 'python -c "open(\'C:/Users/b/Jarvis-Next/data/x\')"', 'printenv']) assert.match(refusal(call(c), PC, policy) ?? '', /without the person's yes/, c);
  assert.ok(refusal(call('cat ../Jarvis-Next/data/tokens/ui.token'), PC, policy), 'from the folder the shell stands in');
  assert.ok(refusal(call('cat ../../Jarvis-Next/data/x', 'C:\\Users\\b\\work\\sub'), PC, policy));
  for (const c of ['npm test', 'npm install x', 'node build.js', 'git commit -m "push it"', 'mkdir -p a && cp x a/', `cat > a.txt << 'EOF'\n${'text '.repeat(1000)}\nEOF`]) assert.equal(refusal(call(c), PC, policy), null, c.slice(0, 60));
  assert.equal(refusal({ tool_name: 'Edit', tool_input: { file_path: 'a' } }, PC, policy), null);
});

test('the hook as claude starts it: a refusal is a deny, an ordinary command says nothing, and a call it cannot read is blocked', () => {
  const [{ hooks: [hook] }] = JSON.parse(guardSettings(PC)).hooks.PreToolUse;
  const run = (input, args = hook.args) => spawnSync(hook.command, args, { input, encoding: 'utf8' });
  const no = run(JSON.stringify(call('git -C . push')));
  assert.equal(no.status, 0);
  assert.equal(JSON.parse(no.stdout).hookSpecificOutput.permissionDecision, 'deny');
  const fine = run(JSON.stringify(call('npm test')));
  assert.deepEqual([fine.status, fine.stdout], [0, '']);
  assert.equal(run('not json').status, 2); // 2 is the only code that blocks
  assert.equal(run(JSON.stringify(call('npm test')), [hook.args[0], 'broken']).status, 2);
});

test('every mode starts claude with it, and hooks cannot be switched off by the project', () => {
  const settings = guardSettings(PC);
  assert.equal(JSON.parse(settings).disableAllHooks, false);
  for (const m of ['auto', 'manual', 'accept-edits', 'plan', 'bypass']) { const a = claudeArgs(m, policy, { settings }); assert.equal(a[a.indexOf('--settings') + 1], settings, m); }
});
