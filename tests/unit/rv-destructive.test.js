// From the review of 2026-12-29 (docs/decisions.md, RV): a destructive command is one however it is spelled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { destructiveCommand } from '../../shared/destructive.js';
import { classifyCommand } from '../../server/core/policy.js';

const policy = JSON.parse(fs.readFileSync(new URL('../../config/server/policy.json', import.meta.url), 'utf8')).opencode;
const YES = `git -C . push --force
git --no-pager push
git -c core.pager=cat push
git --git-dir=.git --work-tree . reset --hard
git -C . reset --hard HEAD~1
git -C . clean -fdx
git checkout .
git checkout HEAD -- src
git checkout -f main
git switch --discard-changes main
git stash clear
git branch --delete --force x
git branch -df x
git reflog expire --expire=now --all
git -c alias.x=!calc x
"C:\\Program Files\\Git\\cmd\\git.exe" push
rm -f -r x
rm -Rf x
rm --recursive x
rm x -r
/bin/rm -rf x
"rm" -rf x
r\\m -rf x
r^m -rf x
Remove-Item x -Recurse
remove-item -rec x
RI x -R
del /q /s x
del /q/s x
rd x
find . -delete
find . -name "*.js" -exec rm -rf {} +
find . -type f | xargs rm -rf
fd -x rm -rf
truncate -s 0 a.txt
shred a.txt
robocopy e . /MIR
rsync -a --delete e/ .
gh repo delete x --yes
gh pr merge 3
gh api -X DELETE repos/a/b
npm publish
npm --access public publish
cargo publish
Stop-Computer
Restart-Computer -Force
Clear-RecycleBin -Force
bash -c "git -C . push"
bash -lc 'cd x && rm -r -f y'
cmd /c "del /q /s x"
cmd /c rd x
powershell -Command "Remove-Item x -Recurse"
powershell Remove-Item x -Recurse
pwsh -c 'cmd /c "git -C . push"'
eval "rm -f -r x"
echo hi; git -C . push
echo hi && FOO=1 git -C . push
echo $(git -C . push)
echo \`git -C . push\`
(git -C . push)
if true; then rm -f -r x; fi
env FOO=1 nohup rm -f -r x
timeout 5 git -C . push
git -C . \\
 push
echo 'it is open; rm -f -r x`.split('\n').join('\u0000').replace('\\\u0000 push', '\\\n push').split('\u0000');
const NO = `git status
git -C . status
git log --oneline -n 5
git diff HEAD~1 -- src/app.js
git add .
git commit -m "push the reset button; rm nothing"
git commit -m "fix: git push --force was refused"
git fetch origin
git pull
git checkout main
git checkout -b feature
git switch main
git stash
git branch -d merged
git branch -a
git clean -n
git reset HEAD a.js
rm a.txt
rm -f a.txt
del a.txt
Remove-Item a.txt -Force
find . -name "*.js"
find . -name "*.js" -exec grep -l x {} +
grep -r "rm -rf" src
echo "rm -rf x"
npm run build
npm test
npm install
npm run publish-notes
cargo build --release
gh pr list
gh pr view 3
gh api repos/a/b
robocopy a b /E
rsync -a a/ b/
docker ps
node scripts/truncate.js
python -c "print(1)"
mkdir -p a/b
cp -r a b
tar -xzf a.tgz
bash build.sh -r
cmd /c dir
powershell -Command "Get-ChildItem -Recurse"
make clean`.split('\n');

test('destructive commands are found past options, flag order, quotes, wrappers and other shells', () => {
  for (const c of YES) assert.ok(destructiveCommand(c), c);
});

test('ordinary commands are not, also when they only speak of one', () => {
  for (const c of NO) assert.equal(destructiveCommand(c), null, c);
});

test('they are T3 for the coding agent, so Accept edits and Bypass ask too', () => {
  for (const c of YES) assert.equal(classifyCommand(c, policy, { os: 'win32', workspace: 'C:\\ws' }).tier, 'T3', c);
});

test('a long or strange text is read quickly', () => {
  const t = Date.now();
  for (const c of ['xargs '.repeat(250), '('.repeat(1500), '"'.repeat(1499), 'sudo env '.repeat(160), 'bash -c "'.repeat(160), `${'a '.repeat(700)}rm`]) destructiveCommand(c);
  assert.ok(Date.now() - t < 1500, `${Date.now() - t} ms`);
});
