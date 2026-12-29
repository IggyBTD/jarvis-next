// Runs before every tool call of a Claude Code run (its PreToolUse hook, set by claude-manager.js) and refuses the commands JARVIS would ask
// about in every mode: the same check the bridge makes for OpenCode (server/core/policy.js classifyCommand, T3). A headless run cannot ask,
// so what needs a yes is a no here. The --disallowedTools rules (shared/claude-args.js) stay as well: they are prefixes, which "git -C .
// push" goes past. Started by claude as: node claude-guard.js <what the manager says, base64>, with the call as JSON on stdin.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classifyCommand } from '../../server/core/policy.js';
import { isMain } from '../../shared/util.js';

const POLICY = new URL('../../config/server/policy.json', import.meta.url);
const LONGEST = 30_000; // characters; longer than OpenCode's limit, since Claude writes files and commit messages in one command

/** Why this call may not run, or null. ctx: { os, workspace, protect }. */
export function refusal(call, ctx, policy) {
  const command = call?.tool_input?.command;
  if (typeof command !== 'string') return null; // files are held by the Read and Edit rules
  const cwd = typeof call.cwd === 'string' && call.cwd ? call.cwd : ctx.workspace; // where the shell stands now
  const r = classifyCommand(command, { ...policy, maxCommandLength: LONGEST }, { os: ctx.os, workspace: cwd, trusted: [ctx.workspace], protected: ctx.protect ?? [] });
  return r.tier === 'T3' ? `JARVIS does not run this without the person's yes, and nobody can be asked in this run: ${r.reason}. Do not look for a way around it. Leave this step out and say in your answer what is left to do by hand.` : null;
}

// --settings for the run. args: the program is started without a shell, so no path has to be quoted. disableAllHooks: a project's own
// settings could say true, and these outrank them.
export function guardSettings({ os, workspace, protect }) {
  const args = [fileURLToPath(import.meta.url), Buffer.from(JSON.stringify({ os, workspace, protect })).toString('base64')];
  return JSON.stringify({ disableAllHooks: false, hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: process.execPath, args, timeout: 30 }] }] } });
}

if (isMain(import.meta.url)) {
  try {
    const ctx = JSON.parse(Buffer.from(process.argv[2], 'base64').toString('utf8'));
    const why = refusal(JSON.parse(fs.readFileSync(0, 'utf8')), ctx, JSON.parse(fs.readFileSync(POLICY, 'utf8')).opencode);
    if (why) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
  } catch (e) { process.stderr.write(`JARVIS could not check this call, so it does not run: ${e.message}`); process.exitCode = 2; } // 2 blocks the call; any other code would let it through
}
