// From the review of 2026-12-29 (docs/decisions.md, RV).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scan } from '../../scripts/check-chokepoint.js';
import { ROOT } from '../../server/core/config.js';
import { tmpDir, rmDir } from '../helpers.js';

test('the check sees child_process however it is loaded, and a file that goes to an agent by its port', () => {
  const planted = {
    'server/a.js': "const cp = await import('node:child_process'); cp.spawn('cmd', []);\n",
    'server/b.js': "const cp = process.getBuiltinModule('child_process'); cp.spawn('cmd', []);\n",
    'server/c.js': "import cp from 'node:child_process'; cp['exec']('x');\n",
    'server/d.js': 'await fetch(`http://${m.host}:${m.agentPort}/action`, { method: \'POST\' });\n',
  };
  const root = tmpDir('choke');
  for (const [rel, text] of Object.entries(planted)) { fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
  try {
    const found = scan(root);
    for (const f of Object.keys(planted)) assert.ok(found.some((p) => p.startsWith(f)), `${f}: ${found.join('; ')}`);
    assert.ok(found.some((p) => p.startsWith('server/c.js') && /calls exec/.test(p)));
  } finally { rmDir(root); }
  assert.deepEqual(scan(ROOT), [], 'the repository itself passes');
});
