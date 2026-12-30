// From the review of 2026-12-29 (docs/decisions.md, RV).
// A download left half way closes its file, a broken upgrade is closed, a bad body is the caller's mistake, and a long project list saves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { makeRig, startApi } from '../rig.js';
import { request, tmpDir, rmDir, waitFor } from '../helpers.js';

test('http edges', async () => {
  const r = await makeRig();
  const api = await startApi(r);
  const root = tmpDir('rv-dist');
  const port = Number(new URL(api.url).port);
  try {
    fs.mkdirSync(path.join(root, 'dist'));
    fs.writeFileSync(path.join(root, 'dist', 'big.bin'), Buffer.alloc(8 * 1024 * 1024));
    r.cfg.root = root;
    const open = () => fs.readdirSync('/proc/self/fd').filter((n) => { try { return fs.readlinkSync(`/proc/self/fd/${n}`).endsWith('big.bin'); } catch { return false; } }).length;
    if (fs.existsSync('/proc/self/fd')) {
      for (let i = 0; i < 5; i++) await new Promise((ok) => { const q = http.get(`${api.url}/big.bin`, (res) => res.once('data', () => { q.destroy(); ok(); })); q.on('error', () => {}); });
      await waitFor(() => open() === 0);
    }

    const answer = await new Promise((ok, no) => {
      const s = net.connect(port, '127.0.0.1', () => s.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'));
      let got = '';
      s.on('data', (d) => { got += d; });
      s.on('close', () => ok(got));
      s.on('error', no);
      s.setTimeout(2000, () => { s.destroy(); no(new Error('the socket stayed open')); });
    });
    assert.match(answer, /^HTTP\/1\.1 400/);

    for (const body of ['{oops', 'null', '[1]']) {
      const out = await request(`${api.url}/api/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      assert.equal(out.status, 400, body);
    }

    const projects = Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, name: `Project ${i} ${'n'.repeat(400)}` }));
    const put = await request(`${api.url}/api/projects`, { method: 'PUT', headers: { authorization: `Bearer ${api.uiToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ projects }) });
    assert.equal(put.status, 200);
  } finally { rmDir(root); await api.close(); await r.close(); }
});
