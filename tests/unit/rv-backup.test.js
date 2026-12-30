// From the review of 2026-12-29 (docs/decisions.md, RV).
// The backup holds what the person would miss, never a token, and a restore does not undo a revoke or run beside the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { backup, restore } from '../../scripts/backup-data.js';
import { tmpDir, rmDir } from '../helpers.js';

test('memory, projects, accounts and devices are copied; restore leaves the device list and the lock of today', () => {
  const dir = tmpDir('rv-bk');
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
  const names = ['memory/state.json', 'profile.md', 'projects.json', 'project.json', 'accounts.json', 'accounts-microsoft.json', 'accounts-github.json', 'devices.json', 'chat-lock.json', 'shown-routines.json'];
  try {
    for (const n of names) write(n, 'old');
    write('tokens/google-x.enc', 'secret');
    write('opensky.json', 'secret');
    const { name } = backup(dir);
    for (const n of names) assert.ok(fs.existsSync(path.join(dir, 'backups', name, n)), n);
    assert.ok(!fs.existsSync(path.join(dir, 'backups', name, 'tokens')) && !fs.existsSync(path.join(dir, 'backups', name, 'opensky.json')));
    for (const n of names) write(n, 'new');
    assert.throws(() => restore(dir, name, { running: () => true }), /stop JARVIS/);
    assert.equal(fs.readFileSync(path.join(dir, 'projects.json'), 'utf8'), 'new');
    restore(dir, name, { running: () => false });
    assert.equal(fs.readFileSync(path.join(dir, 'projects.json'), 'utf8'), 'old');
    assert.equal(fs.readFileSync(path.join(dir, 'devices.json'), 'utf8'), 'new', 'a token revoked since stays revoked');
    assert.equal(fs.readFileSync(path.join(dir, 'chat-lock.json'), 'utf8'), 'new');
    fs.rmSync(path.join(dir, 'devices.json'));
    restore(dir, name, { running: () => false });
    assert.equal(fs.readFileSync(path.join(dir, 'devices.json'), 'utf8'), 'old', 'with none left the copy comes back');
  } finally { rmDir(dir); }
});
