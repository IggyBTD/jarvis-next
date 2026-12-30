// From the review of 2026-12-29 (docs/decisions.md, RV).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createActionRunner } from '../../src/core/action-runner.js';

const actions = [
  { name: 'run_command', primary: 'command', kind: 'command', tier: 'auto', effect: 'local-mutate', parameters: { type: 'object', properties: { command: { type: 'string' } } } },
  { name: 'send', primary: 'to', tier: 'ask', effect: 'publish', parameters: { type: 'object', properties: { to: { type: 'string' } } } },
  { name: 'note', primary: 'path', tier: 'ask', effect: 'local-write', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
];

// what the card was offered for one call: a rule that would end the question, or none
async function offered(name, args, { rules = {}, mode = 'normal' } = {}) {
  let rule;
  const runner = createActionRunner({ actions, handlers: { run_command: () => 'ok', send: () => 'ok', note: () => 'ok' }, getRules: () => rules, getMode: () => mode, approve: async (r) => { rule = r.suggestedRule; return 'deny'; } });
  await runner.run({ name, arguments: JSON.stringify(args) });
  return rule;
}

test('"Always allow" is offered only where the rule would be followed', async () => {
  assert.equal(await offered('note', { path: 'a.md' }), 'note(a.md)');
  assert.equal(await offered('run_command', { command: 'npm test' }, { mode: 'normal', rules: { ask: [] } }), undefined); // runs without asking
  assert.equal(await offered('run_command', { command: 'rm a.txt' }, { rules: { ask: ['run_command(rm *)'] } }), null); // an ask rule outranks
  assert.equal(await offered('run_command', { command: 'npm test' }, { mode: 'careful' }), null); // Manual asks whatever the rules say
  assert.equal(await offered('run_command', { command: 'echo $(whoami)' }), null); // never covered by a rule
  assert.equal(await offered('send', { to: 'a@b.c' }), null); // publishing always asks
});
