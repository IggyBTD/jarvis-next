// From the review of 2026-12-29 (docs/decisions.md, RV).
// Skills on the server (RV-43): the lines in the stable start of the prompt, use_skill, and /name typed in the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, rmDir } from '../helpers.js';
import { makeRig } from '../rig.js';
import { createSkills, registerSkillTools } from '../../server/core/skills.js';
import { createOrchestrator } from '../../server/core/orchestrator.js';
import { createQueue } from '../../server/core/llm-queue.js';
import { createLlmClient } from '../../server/core/llm-client.js';
import { askWhenTainted, isTainted, stateFromHistory, stateOf } from '../../server/core/taint.js';
import { writablePath } from '../../agent/registry/common.js';

const put = (dir, name, description, body) => {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`);
};

test('the folder: one line each, odd entries left out, a name is never a path', () => {
  const dir = tmpDir('skills'), out = tmpDir('outside');
  try {
    put(dir, 'review', 'Look   at the changes', 'Run git diff.');
    put(out, 'evil', 'from elsewhere', 'no');
    fs.mkdirSync(path.join(dir, 'empty'));
    fs.symlinkSync(path.join(out, 'evil'), path.join(dir, 'linked'), 'junction');
    put(dir, 'huge', 'too big', 'x'.repeat(70_000));
    const skills = createSkills({ dir });
    assert.deepEqual(skills.list(), [{ name: 'review', description: 'Look at the changes' }]);
    assert.equal(skills.find('/Review').body, 'Run git diff.');
    for (const bad of ['../evil', path.join(out, 'evil'), 'linked', 'constructor', '__proto__']) assert.equal(skills.find(bad), null, bad);
    assert.deepEqual(skills.typed('/review the parser\nand the tests'), { name: 'review', body: 'Run git diff.', task: 'the parser\nand the tests' });
    assert.equal(skills.typed('/nothing to do'), null);
    assert.equal(skills.typed('read /review'), null);
    assert.deepEqual(createSkills({ dir: path.join(dir, 'gone') }).list(), []);
  } finally { rmDir(dir); rmDir(out); }
});

async function rig(dir) {
  const r = await makeRig();
  const skills = createSkills({ dir });
  registerSkillTools(r.router, skills);
  const orchestrator = createOrchestrator({ llm: createLlmClient({ config: r.cfg.models, sleepFn: async () => {} }), queue: createQueue({ concurrency: 1 }), router: r.router, prompts: r.prompts, conversations: r.conversations, targetState: r.target, bus: r.bus, models: r.cfg.models, skills });
  return { ...r, orchestrator, skills };
}
const sent = (r, i = -1) => r.model.requests.at(i).body;
const systemOf = (body) => body.messages[0].content;

test('the lines stand in the prompt, the same for the whole chat, and use_skill gives the text unwrapped and untainting', async () => {
  const dir = tmpDir('skills');
  put(dir, 'handoff', 'Write the notes', 'Step one. Step two.');
  const r = await rig(dir);
  try {
    r.model.script({ toolCalls: [{ name: 'use_skill', arguments: { name: 'handoff' } }] }, { content: 'done' });
    await r.orchestrator.runTurn({ convId: 'c1', text: 'hand off' });
    assert.match(systemOf(sent(r, 0)), /<skills>[\s\S]*- handoff: Write the notes\n<\/skills>/);
    assert.ok(sent(r, 0).tools.some((t) => t.function.name === 'use_skill'));
    const result = sent(r).messages.find((m) => m.role === 'tool').content;
    assert.match(result, /use_skill finished:\nStep one\. Step two\./);
    assert.doesNotMatch(result, /untrusted/);
    assert.equal(isTainted(stateOf(r.conversations.get('c1'))), false);
    assert.equal(isTainted(stateFromHistory(r.conversations.get('c1').messages)), false);

    put(dir, 'later', 'Added meanwhile', 'x');
    r.model.script({ content: 'ok' });
    await r.orchestrator.runTurn({ convId: 'c1', text: 'again' });
    assert.equal(systemOf(sent(r)), systemOf(sent(r, 0)), 'the start of the prompt does not change within a chat (L-08)');
    r.model.script({ content: 'ok' });
    await r.orchestrator.runTurn({ convId: 'c2', text: 'hi' });
    assert.match(systemOf(sent(r)), /- later: Added meanwhile/);
  } finally { await r.close(); rmDir(dir); }
});

test('a name that is no skill is an error, and without skills there is neither list nor tool', async () => {
  const dir = tmpDir('skills');
  const r = await rig(dir);
  try {
    r.model.script({ content: 'ok' });
    await r.orchestrator.runTurn({ convId: 'c1', text: 'hi' });
    assert.doesNotMatch(systemOf(sent(r)), /<skills>/);
    assert.ok(!sent(r).tools.some((t) => t.function.name === 'use_skill'));
    put(dir, 'review', 'r', 'b');
    const res = await r.router.invoke({ name: 'use_skill', args: { name: '../../secrets' } }, { target: 'pc', source: 'user' });
    assert.equal(res.ok, false);
    assert.match(res.content, /there is no skill called that/);
  } finally { await r.close(); rmDir(dir); }
});

test('/name task: the model gets the skill, the chat keeps what the person typed', async () => {
  const dir = tmpDir('skills');
  put(dir, 'review', 'r', 'Read the diff.');
  const r = await rig(dir);
  try {
    r.model.script({ content: 'ok' }, { content: 'again' });
    await r.orchestrator.runTurn({ convId: 'c1', text: '/review the parser' });
    const asked = () => sent(r).messages.find((m) => m.role === 'user');
    assert.match(asked().content, /^Follow the skill "review":\n\nRead the diff\.\n\nTask: the parser/);
    assert.equal(asked().skill, undefined);
    assert.equal(r.conversations.get('c1').messages[0].content, '/review the parser');
    await r.orchestrator.runTurn({ convId: 'c1', text: 'and now?' });
    assert.match(asked().content, /^Follow the skill "review"/, 'it stays for the rest of the chat');
    // only what a person typed runs one
    r.model.script({ content: 'ok' });
    await r.orchestrator.runTurn({ convId: 'c2', text: '/review x', source: 'voice' });
    assert.match(asked().content, /^\/review x/);
  } finally { await r.close(); rmDir(dir); }
});

test('nobody is asked for using a skill in a tainted chat', () => {
  assert.equal(askWhenTainted('use_skill', { name: 'review' }), null);
});

test('no file tool writes into the skills folder', () => {
  const root = tmpDir('install');
  try {
    fs.mkdirSync(path.join(root, 'skills'));
    const ctx = { os: process.platform, files: { roots: { [process.platform]: [root] } }, workspaceDir: root, jarvisDir: root };
    assert.throws(() => writablePath(path.join(root, 'skills', 'x', 'SKILL.md'), ctx), /skills folder/);
    assert.throws(() => writablePath('Skills/x/SKILL.md', ctx), /skills folder/);
    assert.ok(writablePath('notes.md', ctx));
  } finally { rmDir(root); }
});
