// From the review of 2026-12-29 (docs/decisions.md, RV).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyCommand } from '../../server/core/policy.js';

const policy = JSON.parse(fs.readFileSync(new URL('../../config/server/policy.json', import.meta.url), 'utf8')).opencode;
const MAC = { os: 'darwin', workspace: '/Users/b/work', trusted: [], protected: ['/Users/b/.ssh', '/Users/b/JARVIS'] };
const WIN = { os: 'win32', workspace: 'C:\\Users\\b\\work', trusted: [], protected: ['C:\\Users\\b\\.ssh', 'C:\\Users\\b\\JARVIS'] };

test('a backslash or a wildcard never hides where a read-only command looks (Mac, and Git Bash or cmd on Windows)', () => {
  const cls = (c, scope) => classifyCommand(c, policy, scope).class;
  for (const c of ['cat .\\./.ssh/id_rsa', 'cat .\\./JARVIS/data/tokens/mac.token', 'cat \\/etc/passwd', 'git diff .\\./a .\\./b', 'cat .*/x', 'cat link*/x', 'cat lin?', 'ls .*']) assert.notEqual(cls(c, MAC), 'allow', `mac: ${c}`);
  for (const c of ['cat .\\./.ssh/id_rsa', 'dir .^.\\', 'cat .^./x', 'cat src/.\\./.\\./x', 'git diff .\\./a .\\./b', 'Get-Content li*', 'cat C:\\/Users/b/.ssh/id_rsa']) assert.notEqual(cls(c, WIN), 'allow', `win: ${c}`);
  for (const c of ['cat src/a.js', 'ls src/*.js', 'git log --oneline -n 5', 'git diff HEAD~1 -- src/app.js']) assert.equal(cls(c, MAC), 'allow', `mac: ${c}`);
  for (const c of ['cat src\\a.js', 'Get-Content .\\src\\a.js', 'Get-Content C:\\Users\\b\\work\\src\\a.js', 'Get-ChildItem -Path src -Recurse -Filter *.js', 'dir .\\src', 'Select-String -Path a.js -Pattern foo.*bar', 'git show HEAD^']) assert.equal(cls(c, WIN), 'allow', `win: ${c}`);
});

test('a protected folder spelled with a backslash inside is still T3', () => {
  assert.equal(classifyCommand('cp /Users/b/.s\\sh/id_rsa x', policy, MAC).tier, 'T3');
  assert.equal(classifyCommand('cp /Users/b/JAR\\VIS/x y', policy, MAC).tier, 'T3');
  assert.equal(classifyCommand('cp C:/Users/b/.s\\sh/id_rsa x', policy, WIN).tier, 'T3');
  assert.equal(classifyCommand('cp /c/Users/b/.s\\sh/id_rsa x', policy, WIN).tier, 'T3');
  assert.equal(classifyCommand('cp my\\ file.txt other.txt', policy, MAC).tier, 'T2'); // a space written the shell's way is an ordinary file
});
