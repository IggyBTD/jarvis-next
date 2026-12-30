// From the review of 2026-12-29 (docs/decisions.md, RV).
// The browser's own proxy survives a broken answer and closes what it opened; addresses that are not public are refused however
// they are written; a flight form is not taken for a password form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createPinProxy } from '../../sidecars/browser-guard/pin-proxy.js';
import { checkUrl, isPrivateAddress, hostMatches, isSensitiveField } from '../../sidecars/browser-guard/guard.js';
import { waitFor } from '../helpers.js';

const auth = (p) => `Basic ${Buffer.from(`${p.username}:${p.password}`).toString('base64')}`;
const listen = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
// a server that keeps count of the connections that are open to it
const counting = (onData = () => {}) => {
  const open = new Set(); let seen = 0;
  const server = net.createServer((s) => { open.add(s); seen += 1; s.on('close', () => open.delete(s)); s.on('error', () => {}); s.on('data', (d) => onData(s, d)); });
  return { server, open, seen: () => seen, end: () => { for (const s of open) s.destroy(); server.close(); } };
};
const connectTo = (proxy) => new Promise((ok) => { const u = new URL(proxy.url); const s = net.connect({ host: u.hostname, port: Number(u.port) }, () => ok(s)); s.on('error', () => {}); });

test('an answer with a status Node will not send on is a 502, not the end of the sidecar', async () => {
  const bad = counting((s) => s.end('HTTP/1.1 099 Nope\r\nContent-Length: 0\r\n\r\n'));
  const port = await listen(bad.server);
  const proxy = await createPinProxy({ allowLoopback: true });
  try {
    const u = new URL(proxy.url);
    const status = await new Promise((ok, no) => http.get({ host: u.hostname, port: u.port, path: `http://127.0.0.1:${port}/`, headers: { 'proxy-authorization': auth(proxy) } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no));
    assert.equal(status, 502);
  } finally { await proxy.close(); bad.end(); }
});

test('when the browser leaves a plain http request, the connection to the site is closed too', async () => {
  const slow = counting();
  const port = await listen(slow.server);
  const proxy = await createPinProxy({ allowLoopback: true });
  try {
    const c = await connectTo(proxy);
    c.write(`GET http://127.0.0.1:${port}/ HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`);
    await waitFor(() => slow.open.size === 1);
    c.destroy();
    await waitFor(() => slow.open.size === 0, { timeout: 2000 });
  } finally { await proxy.close(); slow.end(); }
});

test('a tunnel whose browser left before it was open does not stay open', async () => {
  const quiet = counting();
  const port = await listen(quiet.server);
  const proxy = await createPinProxy({ allowLoopback: true, resolve: async () => { await new Promise((r) => setTimeout(r, 200)); return [{ address: '127.0.0.1', family: 4 }]; } });
  try {
    for (const head of ['CONNECT slow.test', 'GET http://slow.test']) {
      const c = await connectTo(proxy);
      c.write(head.startsWith('CONNECT') ? `CONNECT slow.test:${port} HTTP/1.1\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n` : `GET http://slow.test:${port}/ HTTP/1.1\r\nHost: slow.test:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`);
      setTimeout(() => c.resetAndDestroy(), 50);
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(quiet.open.size, 0, head);
    }
  } finally { await proxy.close(); quiet.end(); }
});

test('a dot at the end of a name does not get it past the deny list', async () => {
  const pub = async () => [{ address: '93.184.216.34' }];
  assert.equal(hostMatches('evil.com.', ['evil.com']), true);
  assert.equal(hostMatches('www.evil.com.', ['evil.com']), true);
  assert.equal((await checkUrl('https://evil.com./', { deny: ['evil.com'], resolve: pub })).ok, false);
  assert.equal((await checkUrl('http://localhost./', { resolve: pub })).ok, false);
  assert.equal((await checkUrl('http://printer.local./', { resolve: pub })).ok, false);
  const proxy = await createPinProxy({ sites: { deny: ['evil.com'] }, resolve: pub });
  try {
    const u = new URL(proxy.url);
    const status = await new Promise((ok, no) => http.get({ host: u.hostname, port: u.port, path: 'http://evil.com./', headers: { 'proxy-authorization': auth(proxy) } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no));
    assert.equal(status, 403);
  } finally { await proxy.close(); }
});

test('IPv6 forms that are not public addresses are refused, public ones are not', () => {
  for (const ip of ['::7f00:1', '::ffff:0:7f00:1', '0:0:0:0:0:ffff:7f00:1', '0:0:0:0:0:0:0:1', 'fec0::1', '2001::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:db8::1', '3fff::1', '5f00::1', '1::1', 'fe80::1%eth0', '64:ff9b:1::a00:1']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['2606:2800:220:1:248:1893:25c8:1946', '2001:4860:4860::8888', '2a00:1450:4003:80f::200e', '::ffff:93.184.216.34', '::ffff:5db8:d822']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('passenger, passport and compass fields are filled; password fields are not', () => {
  for (const name of ['passengerName', 'passport', 'passport_number', 'compass', 'passengers', 'bypass_cache', 'Passenger first name']) assert.equal(isSensitiveField({ type: 'text', name }), false, name);
  for (const name of ['password', 'passwd', 'passcode', 'passphrase', 'pass', 'user_pass', 'loginPass', 'userpass', 'pass1', 'passInput', 'newPassword', 'pwd']) assert.equal(isSensitiveField({ type: 'text', name }), true, name);
});

test('the answer to a cookie notice is not asked about; the same word elsewhere is, and so is anything else inside a notice', async () => {
  const { clickCommits } = await import('../../sidecars/browser-guard/guard.js');
  const p = (says, more = {}) => ({ tag: 'button', type: '', does: 'button', role: '', insideForm: false, download: false, says: [says], to: '', consent: true, ...more });
  const pats = ['pay', 'delete', 'accept', 'allow'];
  for (const t of ['Accept all', 'Accept all cookies', 'Reject all', 'Aceptar todas', 'Tout accepter', 'I agree']) assert.equal(clickCommits(p(t), pats), false, t);
  assert.equal(clickCommits(p('Accept all', { consent: false }), pats), true);
  assert.equal(clickCommits(p('Accept and pay'), pats), true); assert.equal(clickCommits(p('Delete account'), pats), true); assert.equal(clickCommits(p('Accept', { insideForm: true, does: 'submit' }), pats), true);
});
