// From the review of 2026-12-29 (docs/decisions.md, RV).
// Files: nothing is written inside a dot folder or over a file that makes programs run; a copy does not turn a hidden file or a
// key file into one that may be read; a list given to a ready-made script stays the list it was.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { testConfig, tmpDir } from '../helpers.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { runProgram } from '../../agent/registry/common.js';
import { ROOT } from '../../server/core/config.js';
import { DIR } from '../../scripts/pin-scripts.js';

const root = fs.realpathSync(tmpDir('roots'));
const t = testConfig((f) => { f['files.json'].roots = { win32: [root], darwin: [root] }; for (const a of f['actions.json'].actions) a.enabled = true; });
after(() => t.cleanup());
const make = (os) => createRegistry({ cfg: t.cfg, machineId: os === 'win32' ? 'pc' : 'mac', os, scriptsDir: DIR, runProgram: (spec) => (spec.file === process.execPath ? runProgram({ ...spec, cwd: ROOT }) : Promise.resolve({ code: 0, stdout: '', stderr: '' })) });
const registry = make('win32');
const ex = (name, args) => registry.execute(name, { args });
const at = (...p) => path.join(root, ...p);
const put = (file, text) => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text); };

test('write_file, copy_file and move_file do not write inside .git or another dot folder', async () => {
  put('p/.git/config', '[core]\n'); put('p/notes.txt', 'x'); put('p/other.txt', 'x');
  for (const target of ['p/.git/hooks/pre-commit', 'p/.git/config', 'p/.GIT/config', 'p/.vscode/tasks.json', '.hidden/a.txt']) {
    const r = await ex('write_file', { path: at(target), content: '[core]\nfsmonitor = x\n', append: true });
    assert.equal(r.ok, false, target);
  }
  assert.equal(fs.readFileSync(at('p/.git/config'), 'utf8'), '[core]\n');
  assert.equal((await ex('copy_file', { from: at('p/notes.txt'), to: at('p/.git/hooks/pre-commit.txt') })).ok, false);
  assert.equal((await ex('move_file', { from: at('p/other.txt'), to: at('p/.git/x.txt') })).ok, false);
});

test('write_file does not write a file that makes a program run later; ordinary files are written', async () => {
  for (const target of ['q/package.json', 'q/AGENTS.md', 'q/CLAUDE.md', 'q/Makefile', 'q/HEAD', 'q/dist/index.html', 'q/opencode.json']) assert.equal((await ex('write_file', { path: at(target), content: '{}' })).ok, false, target);
  for (const target of ['q/notes.md', 'q/data.json', 'q/head.txt', 'q/report.html']) assert.equal((await ex('write_file', { path: at(target), content: 'x' })).ok, true, target);
});

test('a hidden file or a key file is not copied, moved or zipped into one that may be read', async () => {
  put('s/.env', 'KEY=1'); put('s/id_rsa', 'k'); put('s/.cfg/a.txt', 'x');
  for (const [from, to] of [['s/.env', 's/env.txt'], ['s/.cfg/a.txt', 's/a.txt']]) {
    assert.equal((await ex('copy_file', { from: at(from), to: at(to) })).ok, false, from);
    assert.equal((await ex('move_file', { from: at(from), to: at(to) })).ok, false, from);
    assert.equal(fs.existsSync(at(to)), false);
  }
  assert.equal((await ex('copy_file', { from: at('s/id_rsa'), to: at('s/key') })).ok, false);
  for (const os of ['win32', 'darwin']) assert.equal((await make(os).execute('zip_folder', { args: { path: at('s/.cfg') } })).ok, false, os);
});

test('a list of names with commas in them reaches a script as the names', async () => {
  const run = async (name, args) => { const r = await ex('run_user_script', { name, args: JSON.stringify(args) }); assert.equal(r.ok, true, r.error); return JSON.parse(r.data.stdout); };
  const r = await run('list_tool', { a: ['Paris, France', 'Rome'], do: 'reverse' });
  assert.deepEqual(r.result, ['Rome', 'Paris, France']);
  const s = await run('random', { list: ['Paris, France', 'Rome'] });
  assert.deepEqual(s.order.sort(), ['Paris, France', 'Rome']);
});
