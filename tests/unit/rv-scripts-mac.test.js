// From the review of 2026-12-29 (docs/decisions.md, RV).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { afterUpdate } from '../../scripts/update.js';
import { osArgument, fileBytes, taskXml } from '../../scripts/install.js';
import { tmpDir, rmDir } from '../helpers.js';

test('what an update needs afterwards is done, also after an install that failed', async () => {
  const root = tmpDir('upd');
  const ran = [];
  let npm = 1; // the first npm install fails
  const run = async ({ file, args }) => { ran.push(`${path.basename(file)} ${args.join(' ')}`); return { code: /npm/.test(file) ? npm : 0, stderr: '' }; };
  const after = (r) => { ran.length = 0; return afterUpdate(r, { root, run, platform: 'darwin', log: () => {} }); };
  await after({ written: ['package.json', 'agent/index.js'], packageChanged: true });
  assert.ok(ran.some((c) => c.endsWith('install')));
  assert.ok(!ran.some((c) => c.startsWith('launchctl')), 'not restarted onto missing packages');
  npm = 0;
  await after({ written: [], packageChanged: false }); // the files are the same now
  assert.ok(ran.some((c) => c.endsWith('install')), 'the install that failed is tried again');
  assert.ok(ran.some((c) => c.startsWith('launchctl kickstart')));
  await after({ written: [], packageChanged: false });
  assert.deepEqual(ran, []);
  await after({ written: ['agent/index.js'], packageChanged: false });
  assert.equal(ran.length, 1);
  rmDir(root);
});

test('install.js takes this system when --os is not given, and writes a task file Windows can read', () => {
  assert.equal(osArgument(['node', 'install.js', '--apply']), process.platform);
  assert.equal(osArgument(['node', 'install.js', '--os', 'win32']), 'win32');
  const xml = taskXml({ name: 'x', node: 'n', script: 's', cwd: 'c', user: 'PC\\ann' });
  assert.equal([...xml.matchAll(/<UserId>PC\\ann<\/UserId>/g)].length, 2); // the trigger and the principal
  const bytes = fileBytes('a.xml', xml);
  assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xfe]);
  assert.equal(bytes.toString('utf16le').slice(1), xml);
  assert.equal(fileBytes('a.plist', 'x').toString(), 'x');
});
