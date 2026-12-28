// The app's own files as the server sends them (server/api/http.js): packed for a device over the network, plain for this PC, and kept by the
// browser when the name has the content's hash in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHttpHandler } from '../../server/api/http.js';

test('static files: packed over the network only, the same bytes, and the right time to keep them', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'static-'));
  const js = path.join(root, 'dist', 'assets', 'main-AbCd_12-.js');
  const code = 'export const a = "words that repeat";\n'.repeat(200);
  fs.mkdirSync(path.dirname(js), { recursive: true });
  fs.writeFileSync(js, code);
  fs.writeFileSync(path.join(root, 'dist', 'index.html'), `<!DOCTYPE html>${'<p>page</p>'.repeat(300)}`);
  fs.writeFileSync(path.join(root, 'dist', 'icon.png'), Buffer.alloc(3000));
  const server = http.createServer(createHttpHandler({ cfg: { root, machines: { server: {} } }, log: () => {} }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  const get = (p, headers = {}, method = 'GET') => new Promise((ok, no) => http.request(`${url}${p}`, { method, headers }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) })); }).on('error', no).end());
  const phone = { host: 'pc.tail1234.ts.net', 'accept-encoding': 'gzip, br' };
  try {
    const packed = await get('/assets/main-AbCd_12-.js', phone);
    assert.equal(packed.headers['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(packed.body).toString(), code);
    assert.ok(packed.body.length < code.length / 5);
    assert.match(packed.headers['cache-control'], /immutable/);
    assert.equal(packed.headers['content-type'], 'text/javascript');
    const here = await get('/assets/main-AbCd_12-.js', { 'accept-encoding': 'gzip' });
    assert.equal(here.headers['content-encoding'], undefined, 'this PC gets the file as it is');
    assert.equal(here.body.toString(), code);
    assert.equal((await get('/assets/main-AbCd_12-.js', { host: phone.host })).headers['content-encoding'], undefined, 'nor a browser that did not ask');
    assert.equal((await get('/icon.png', phone)).headers['content-encoding'], undefined);
    const page = await get('/', phone);
    assert.equal(page.headers['content-encoding'], 'gzip');
    assert.equal(page.headers['cache-control'], 'no-cache');
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.equal((await get('/assets/gone-AbCd1234.js', phone)).headers['cache-control'], 'no-cache', 'the page sent for a file that is gone is not kept');
    assert.equal((await get('/assets/main-AbCd_12-.js', phone, 'HEAD')).body.length, 0);
    fs.writeFileSync(js, `${code}// new`); // built again
    assert.match(zlib.gunzipSync((await get('/assets/main-AbCd_12-.js', phone)).body).toString(), /\/\/ new$/);
  } finally { server.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
