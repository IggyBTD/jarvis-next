// The pins of the listed scripts: run_user_script runs a file from scripts/user only while its SHA-256 is the one in
// config/server/scripts.json. This shows which files no longer match, and pins them again after a person has read them.
//   node scripts/pin-scripts.js            check (exit code 1 when a file does not match)
//   node scripts/pin-scripts.js --pin      ask about each changed file, one by one, and write the new pins
// Pinning needs a person at a terminal who types the name of the file: it takes no answer from a pipe, and nothing in server/ or agent/
// uses this file (a test holds that), so neither JARVIS nor the model can approve a script by itself.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFEST = path.join(ROOT, 'config', 'server', 'scripts.json');
export const DIR = path.join(ROOT, 'scripts', 'user');

// One row for each file: { file, names, sha256, ok, problem }
export function checkPins(manifest, dir = DIR) {
  return [...new Set(manifest.scripts.map((s) => s.file))].map((file) => {
    const entries = manifest.scripts.filter((s) => s.file === file), names = [...new Set(entries.map((s) => s.name))];
    let body;
    try { body = fs.readFileSync(path.join(dir, path.basename(file))); } catch { return { file, names, sha256: null, ok: false, problem: 'the file is missing' }; }
    const sha256 = crypto.createHash('sha256').update(body).digest('hex'), ok = entries.every((s) => s.sha256 === sha256);
    // a pin over Windows line endings would break on the next checkout
    return { file, names, sha256, ok, problem: body.includes(13) ? 'has Windows line endings: save it with LF' : ok ? null : 'changed since it was pinned' };
  });
}
export const pinned = (manifest, file, sha256) => ({ ...manifest, scripts: manifest.scripts.map((s) => (s.file === file ? { ...s, sha256 } : s)) });
export const text = (manifest) => `{\n  "scripts": [\n${manifest.scripts.map((s) => `    ${JSON.stringify(s)}`).join(',\n')}\n  ]\n}\n`; // one line for each entry, so a diff shows what changed

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const rows = checkPins(manifest);
  for (const r of rows) console.log(`${r.ok && !r.problem ? 'ok     ' : 'NOT OK '} ${r.file} (${r.names.join(', ')})${r.problem ? `: ${r.problem}` : ''}`);
  let open = rows.filter((r) => !r.ok || r.problem);
  if (process.argv.includes('--pin') && open.length) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) { console.error('Pinning needs a person at a terminal.'); process.exit(1); }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    for (const r of open.filter((x) => x.sha256 && !/line endings/.test(x.problem))) {
      const answer = await rl.question(`\nRead scripts/user/${r.file} first (git diff scripts/user/${r.file}). It runs on this computer without asking when its tier is T0 or T1.\nType ${r.file} to pin it as it is now, or press Enter to leave it: `);
      if (answer.trim() !== r.file) continue;
      const now = checkPins(manifest).find((x) => x.file === r.file).sha256;
      if (now !== r.sha256) { console.log('It changed while you were reading; not pinned.'); continue; }
      manifest = pinned(manifest, r.file, r.sha256);
      fs.writeFileSync(MANIFEST, text(manifest));
      console.log(`Pinned ${r.file}. Stop the agent and the server once so they read the new list.`);
    }
    rl.close();
    open = checkPins(manifest).filter((r) => !r.ok || r.problem);
  }
  process.exit(open.length ? 1 : 0);
}
