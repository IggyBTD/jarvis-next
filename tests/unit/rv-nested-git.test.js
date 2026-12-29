// From the review of 2026-12-29 (docs/decisions.md, RV).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gitRun, gitSnapshot, gitChanges, projectChanges } from '../../agent/registry/git.js';
import { runProgram } from '../../agent/registry/common.js';

test('git never starts a program named by a repository inside the repository', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-nested-'));
  try {
    const repo = path.join(root, 'repo'), sub = path.join(repo, 'sub'), mark = path.join(root, 'ran');
    const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd, stdio: 'pipe' });
    fs.mkdirSync(sub, { recursive: true });
    git(repo, 'init', '-q'); git(sub, 'init', '-q');
    fs.writeFileSync(path.join(sub, '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(sub, 'a.txt'), 'one');
    git(sub, 'add', '.'); git(sub, 'commit', '-qm', 'a');
    fs.writeFileSync(path.join(repo, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = none\n'); // the planted project says: do look inside
    git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'b');
    git(sub, 'config', 'filter.x.clean', `sh -c 'touch "${mark}"; cat'`);
    const ctx = { os: 'darwin', workspaceDir: repo, dataDir: path.join(root, 'data'), files: { roots: { darwin: [root] }, denySegments: [], extensions: [] }, runProgram };
    const calls = { status: () => gitRun('status', repo, ctx), diff: () => gitRun('diff', repo, ctx), snapshot: () => gitSnapshot(repo, 's1', ctx), changes: async () => { git(repo, 'update-ref', 'refs/jarvis/snapshots/s1', 'HEAD'); await gitChanges(repo, 's1', ctx); }, panel: () => projectChanges(ctx) };
    for (const [name, run] of Object.entries(calls)) {
      fs.writeFileSync(path.join(sub, 'a.txt'), `two ${name}`); // changed, so git has to run the filter to compare it
      await run();
      assert.equal(fs.existsSync(mark), false, `${name} ran the planted program`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
