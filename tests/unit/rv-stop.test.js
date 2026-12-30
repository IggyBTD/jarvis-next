// From the review of 2026-12-29 (docs/decisions.md, RV).
// Stop-Jarvis (scripts/jarvis.ps1) may only stop JARVIS. There is no PowerShell in the tests, so the patterns are read out of the
// script and tried on command lines as Windows would show them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../server/core/config.js';

const script = fs.readFileSync(path.join(ROOT, 'scripts', 'jarvis.ps1'), 'utf8');
// $Name = '...' in PowerShell: single quotes, a quote inside is doubled; -match ignores case
const pattern = (name) => {
  const m = script.match(new RegExp(`^\\$${name} = '((?:[^']|'')*)'`, 'm'));
  assert.ok(m, `$${name} is in the script`);
  return new RegExp(m[1].replace(/''/g, "'"), 'i');
};

test('only programs that run JARVIS count by their command line: an editor or a terminal opened on the folder does not', () => {
  const runners = pattern('JarvisRunners');
  for (const name of ['node.exe', 'cargo.exe', 'rustc.exe', 'msedge.exe', 'chrome.exe', 'msedgewebview2.exe']) assert.match(name, runners);
  for (const name of ['Code.exe', 'notepad.exe', 'pwsh.exe', 'powershell.exe', 'cmd.exe', 'explorer.exe', 'WindowsTerminal.exe', 'git.exe', 'claude.exe']) assert.doesNotMatch(name, runners);
});

test('the windows Start-Jarvis opens are recognised, another terminal is not', () => {
  const window = pattern('JarvisWindow');
  const template = script.match(/^\s*\$cmd = "(`\$host.*)"\s*$/m)[1];
  for (const part of ['server', 'agent', 'app']) assert.match(template.replace(/`\$/g, '$').replace('$($p[0])', part), window);
  assert.doesNotMatch("pwsh -NoExit -Command Set-Location 'C:\\Users\\me\\JARVIS'; npm run dev", window);
  assert.doesNotMatch("pwsh -c echo 'jarvis server'", window);
});

test('a part started by hand with a relative path is recognised; npm, vite and tauri of any other project are not', () => {
  const byHand = pattern('JarvisByHand');
  for (const cmd of ['node server/index.js', '"C:\\Program Files\\nodejs\\node.exe" agent/index.js --machine pc', 'node ./server/index.js', 'node sidecars/voice/server.mjs', 'node  "sidecars\\browser\\server.mjs" --port 8765']) assert.match(cmd, byHand);
  for (const cmd of [
    'node C:\\other\\server\\index.js', 'node "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js" run dev', 'node node_modules\\@tauri-apps\\cli\\tauri.js dev',
    'node myserver/index.js', 'node server/index.json', 'node sidecars/other.js',
  ]) assert.doesNotMatch(cmd, byHand);
});

test('the folder is matched with its separator, and a relative command only counts for what listens on a JARVIS port', () => {
  assert.match(script, /\$under = "\$JarvisRoot\\"/);
  assert.doesNotMatch(script, /-like\s+["']\*?\$JarvisRoot/);
  assert.match(script, /\$listening -contains \$\w+\.ProcessId -and \$cmd -match \$JarvisByHand/);
  for (const port of [7410, 7421, 7422, 5174, 8765, 4001]) assert.match(script, new RegExp(`\\$JarvisPorts = @\\([^)]*\\b${port}\\b`));
});
