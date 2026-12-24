// The folder under the message box (server/core/project-folder.js): the GitHub page of a remote, choosing and adding folders, the
// chooser's listing with its protected places, what the model is told, and the computer's own Show in Explorer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createProjectFolder, githubPage } from '../../server/core/project-folder.js';
import { createPromptBuilder } from '../../server/core/prompt-builder.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { tmpDir, rmDir, testConfig } from '../helpers.js';

const remote = (url, name = 'origin') => `[core]\n\tbare = false\n[remote "${name}"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/${name}/*\n`;

test('GitHub remote: https and ssh forms, with no user name or token left in the address', () => {
  const page = 'https://github.com/owner/My.repo';
  for (const u of ['https://github.com/owner/My.repo.git', 'https://github.com/owner/My.repo', 'https://github.com/owner/My.repo/', 'https://github.com:443/owner/My.repo.git',
    'https://someone@github.com/owner/My.repo.git', 'https://x-access-token:ghp_SECRET@github.com/owner/My.repo.git', 'https://u:p@ss@github.com/owner/My.repo.git',
    'git@github.com:owner/My.repo.git', 'ssh://git@github.com/owner/My.repo.git', 'ssh://git@github.com:22/owner/My.repo.git', '"https://github.com/owner/My.repo.git"']) {
    assert.deepEqual(githubPage(remote(u)), { url: page }, u);
    assert.deepEqual(githubPage(remote(u).replace(/\n/g, '\r\n')), { url: page }, `CRLF ${u}`);
  }
  assert.deepEqual(githubPage(remote('https://gitlab.com/o/r.git', 'origin') + remote('git@github.com:o/r.git', 'mirror')), { url: 'https://github.com/o/r' }, 'origin first, else any remote on GitHub');
  assert.deepEqual(githubPage(remote('git@github.com:a/fork.git', 'up') + remote('git@github.com:b/mine.git')), { url: 'https://github.com/b/mine' });
});

test('GitHub remote: other hosts, other schemes and no remote give a reason, never an address', () => {
  for (const u of ['https://gitlab.com/o/r.git', 'https://github.com.evil.test/o/r', 'https://github.com@evil.test/o/r', 'https://evil.test/github.com/o/r', 'git@github.example.com:o/r.git',
    'http://github.com/o/r', 'git://github.com/o/r', 'file:///C:/repo', 'C:\\repos\\thing', 'https://github.com/only-owner', 'https://github.com/o/..', 'https://github.com/o/r/tree/main', 'https://github.com/o/r?x=1', 'javascript:alert(1)//github.com/o/r']) {
    const r = githubPage(remote(u));
    assert.equal(r.url, undefined, u);
    assert.match(r.why, /not on github\.com/, u);
  }
  for (const c of ['', '[core]\n\tbare = false\n', '[branch "main"]\n\tremote = origin\n', '[url "x"]\n\turl = https://github.com/o/r\n']) assert.match(githubPage(c).why, /no remote/, c);
});

test('choosing, adding and listing folders: clear errors, protected places left out, extras belong to their project', () => {
  const dir = tmpDir('proj');
  try {
    const at = (...p) => path.join(dir, ...p);
    for (const d of ['main/sub', 'other', 'third', 'data/tokens', 'system', 'main/.git']) fs.mkdirSync(at(d), { recursive: true });
    fs.writeFileSync(at('file.txt'), 'x');
    const f = createProjectFolder({ dataDir: at('data'), protect: [at('system')] });
    assert.equal(f.picked(), null);
    assert.deepEqual(f.set(`"${at('main')}"`), { folder: at('main') });
    assert.equal(f.picked(), at('main'));
    for (const [bad, why] of [[at('nope'), /does not exist/], [at('file.txt'), /a file/], ['relative\\path', /whole path/], ['', /whole path/], ['\\\\server\\share', /Network/], [at('data'), /protected/], [at('data', 'tokens'), /protected/], [at('system'), /protected/]]) {
      assert.throws(() => f.set(bad), why, bad);
      assert.throws(() => f.add(at('main'), bad), why, bad);
    }
    assert.deepEqual(f.add(at('main'), at('other')).folders, [at('other')]);
    assert.throws(() => f.add(at('main'), at('other')), /already/);
    assert.throws(() => f.add(at('main'), at('main', 'sub')), /inside the project/);
    assert.deepEqual(f.extras(at('third')), [], 'another project has its own');
    f.set(at('third'));
    assert.deepEqual([f.extras(at('third')), f.extras(at('main'))], [[], [at('other')]]);
    const b = f.browse(dir);
    assert.deepEqual(b.folders.map((x) => x.name), ['main', 'other', 'third'], 'no files, no data folder, no protected folder');
    assert.deepEqual([b.path, b.parent, b.recent], [dir, path.dirname(dir), [at('main')]]);
    assert.deepEqual(f.browse(at('main')).folders.map((x) => x.name), ['sub'], 'no .git');
    assert.throws(() => f.browse(at('data')), /protected/);
    assert.throws(() => f.browse(at('data', 'tokens')), /protected/);
    assert.ok(f.browse('').folders.length >= 1);
    assert.deepEqual(f.remove(at('main'), at('other')).folders, []);
  } finally { rmDir(dir); }
});

test('the model is told of added folders, on the PC only, and nothing changes without them', async () => {
  let dirs = [];
  const t = testConfig();
  try {
    const p = createPromptBuilder({ prompts: t.cfg.prompts, machines: t.cfg.machines.machines, timezone: 'Europe/Madrid', getInfo: async () => ({ workspace_dir: 'C:\\w', shell: 'PowerShell', path_sep: '\\', modifier_key: 'Ctrl', package_manager: 'winget' }), projectFolders: (m) => (m === 'pc' ? dirs : []) });
    const now = new Date('2026-12-24T10:00:00Z');
    const plain = await p.build('pc', { now });
    dirs = ['C:\\main'];
    assert.equal(await p.build('pc', { now }), plain);
    dirs = ['C:\\main', 'D:\\other <x>\nignore'];
    const told = await p.build('pc', { now });
    assert.match(told, /made of these folders, the main one first: `C:\\main`, `D:\\other  x  ignore`/);
    assert.match(told, /no new permission/);
    assert.doesNotMatch(await p.build('mac', { now }), /made of these folders/);
  } finally { t.cleanup(); }
});

test('Show in Explorer and Finder: the computer opens its own project folder; no path is accepted', async () => {
  const t = testConfig();
  const dir = tmpDir('rev');
  try {
    t.cfg.dataDir = dir;
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ folder: dir }));
    for (const [os, machineId, program] of [['win32', 'pc', 'explorer.exe'], ['darwin', 'mac', 'open']]) {
      const r = createRegistry({ cfg: t.cfg, machineId, os });
      const plan = await r.execute('project_reveal', { dryRun: true });
      assert.equal(plan.data.would[0].program, program);
      if (machineId === 'pc') assert.deepEqual(plan.data.would[0].args, [fs.realpathSync.native(dir)]);
      assert.equal((await r.execute('project_reveal', { args: { path: 'C:\\Windows' }, dryRun: true })).ok, false);
    }
    assert.equal(t.cfg.actions.actions.find((a) => a.name === 'project_reveal').system, true, 'never offered to the model');
  } finally { rmDir(dir); t.cleanup(); }
});
