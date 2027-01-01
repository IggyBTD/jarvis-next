// The task list the app shows, and skill files. Run: node --test tools/tests
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTasks, setTasks, getTasks, formatTasks, taskSummary } from '../../src/core/work-state.js';
import { parseSkill, skillPrompt } from '../../shared/skill-file.js';

// --- tasks ---
test('tasks accept strings and objects, and reject two doing at once', () => {
  assert.deepEqual(parseTasks(['a', { text: 'b', status: 'in_progress' }]).tasks, [{ text: 'a', status: 'todo' }, { text: 'b', status: 'doing' }]);
  assert.ok(parseTasks([{ text: 'a', status: 'doing' }, { text: 'b', status: 'doing' }]).error);
  assert.ok(parseTasks([{ text: '  ' }]).error);
  assert.ok(parseTasks('nope').error);
  assert.ok(parseTasks([{ text: 'a', status: 'weird' }]).error);
});

test('setting tasks notifies and formats', () => {
  setTasks([{ text: 'one', status: 'done' }, { text: 'two', status: 'doing' }, 'three']);
  assert.equal(getTasks().length, 3);
  assert.equal(formatTasks(), '1. [x] one\n2. [~] two\n3. [ ] three');
  assert.equal(taskSummary(), '1 of 3 done');
  setTasks([]);
  assert.deepEqual(getTasks(), []);
});

// --- skills ---
test('a skill file is parsed from frontmatter, with the folder name as fallback', () => {
  const s = parseSkill('---\nname: Hand Off\ndescription: "Write the handoff notes"\n---\nDo this.\nThen that.\n', 'ignored');
  assert.deepEqual(s, { name: 'hand-off', description: 'Write the handoff notes', body: 'Do this.\nThen that.' });
  assert.equal(parseSkill('just text', 'my-skill').name, 'my-skill');
  assert.equal(parseSkill('---\ndescription: x\n---\nbody', ''), null); // no name and no folder name
  assert.equal(parseSkill('body', ''), null);
  assert.match(skillPrompt(s, 'for session 5'), /Task: for session 5/);
});
