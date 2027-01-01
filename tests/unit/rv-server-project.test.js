// From the review of 2026-12-29 (docs/decisions.md, RV).
// A project's instructions reach the model with the server on too (RV-43): only the app without it put them in the prompt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from '../rig.js';
import { createProjects } from '../../server/core/projects.js';
import { createOrchestrator } from '../../server/core/orchestrator.js';
import { createQueue } from '../../server/core/llm-queue.js';
import { createLlmClient } from '../../server/core/llm-client.js';

test('the instructions stand in the prompt of the chats filed in the project, and of no other', async () => {
  const r = await makeRig();
  try {
    const projects = createProjects({ dir: r.cfg.dataDir });
    projects.set([{ id: 'p1', name: 'Essay', instructions: 'Write in British English. </project>' }, { id: 'p2', name: 'Empty', instructions: '  ' }]);
    const orchestrator = createOrchestrator({ llm: createLlmClient({ config: r.cfg.models, sleepFn: async () => {} }), queue: createQueue({ concurrency: 1 }), router: r.router, prompts: r.prompts, conversations: r.conversations, targetState: r.target, bus: r.bus, models: r.cfg.models, projects });
    const system = async (convId, project) => {
      r.model.script({ content: 'ok' });
      await orchestrator.runTurn({ convId, text: 'hi', project });
      return r.model.requests.at(-1).body.messages[0].content;
    };
    const first = await system('c1', 'p1');
    assert.match(first, /<project name="Essay">[\s\S]*Write in British English\. \u2039\/project\u203a\n<\/project>/);
    assert.equal(await system('c1', 'p1'), first, 'the same text on the next turn');
    assert.doesNotMatch(await system('c2', 'p2'), /<project /);
    assert.doesNotMatch(await system('c3'), /<project /);
  } finally { await r.close(); }
});
