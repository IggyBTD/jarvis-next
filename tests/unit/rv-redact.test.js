// From the review of 2026-12-29 (docs/decisions.md, RV).
// The log keeps no words of a note, a typed field or a file, also of a call that arrived cut off; secret files are not shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { redact } from '../../server/core/audit-log.js';
import { createProjectFiles } from '../../server/core/project-files.js';
import { makeRig } from '../rig.js';
import { tmpDir, rmDir } from '../helpers.js';

test('text and content are left out of the log, and so are arguments that could not be read', async () => {
  const out = redact({ text: 'my diagnosis', content: 'the whole file', path: 'a.txt', context: 'kept' });
  assert.deepEqual([out.text, out.content, out.path, out.context], ['[redacted]', '[redacted]', 'a.txt', 'kept']);
  const r = await makeRig();
  try {
    await r.router.invoke({ name: 'set_clipboard', args: null, arguments: '{"text":"the pin is 4921' }, { target: 'pc', source: 'user' });
    const line = r.audit.tail(1)[0];
    assert.doesNotMatch(JSON.stringify(line), /4921/);
    assert.equal(line.args.unreadable, '24 characters');
  } finally { await r.close(); }
});

test('the Files tab never opens a file that holds logins', () => {
  const dir = tmpDir('rv-secret');
  const files = createProjectFiles({ dataDir: tmpDir('rv-data') });
  try {
    for (const name of ['.git-credentials', 'secrets.json', 'service-account-prod.json', '.htpasswd', '.pypirc']) {
      fs.writeFileSync(path.join(dir, name), 'x');
      assert.throws(() => files.read(dir, name), /password or key/, name);
    }
  } finally { rmDir(dir); }
});
