// From the review of 2026-12-29 (docs/decisions.md, RV).
// Adding to a text file never rewrites one that is not UTF-8: every accented letter of an Excel CSV would be lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { files as google } from '../../server/core/writes/google.js';
import { files as microsoft } from '../../server/core/writes/microsoft.js';

test('a Windows-1252 or UTF-16 file is left as it is; a UTF-8 one is added to', async () => {
  const BYTES = { latin: Buffer.from('caf\u00e9;1\n', 'latin1'), wide: Buffer.from('\ufeffa;1\n', 'utf16le'), plain: Buffer.from('caf\u00e9;1'), bom: Buffer.from('\ufeffa;1\n') };
  for (const [service, provider] of [['google', google], ['microsoft', microsoft]]) {
    for (const [name, bytes] of Object.entries(BYTES)) {
      let written = null;
      const read = (as) => (as === 'bytes' ? bytes : bytes.toString('utf8'));
      const g = { endpoints: {}, api: service === 'google'
        ? async (_base, _path, as, o) => { if (o?.method === 'PATCH') written = o.body; return as === 'json' ? {} : read(as); }
        : async (_path, _headers, o) => { if (o?.method === 'PUT') written = o.body; return read(o?.as); } };
      const run = provider.append(g, { id: 'f', content: 'two' }, { type: 'text/csv', name: 'a.csv', size: bytes.length });
      if (name === 'latin' || name === 'wide') {
        await assert.rejects(run, /UTF-8/, `${service} ${name}`);
        assert.equal(written, null);
      } else {
        await run;
        assert.equal(written, `${bytes.toString('utf8').replace(/\n$/, '')}\ntwo`, `${service} ${name}`);
      }
    }
  }
});
