// From the review of 2026-12-29 (docs/decisions.md, RV).
// One bad request or message does not end the voice sidecar. The speech library is replaced, so no model is needed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';
import { tmpDir, rmDir, waitFor, request } from '../helpers.js';
import { resolveAsr } from '../../sidecars/voice/util.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'config', 'voice.json'), 'utf8'));
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
let dir, child, port, output = '';

before(async () => {
  dir = tmpDir('rv-sidecar');
  const stub = path.join(dir, 'no-sherpa.mjs');
  const none = path.join(dir, 'no-sherpa.cjs');
  // a synthesizer that loads and says nothing, with empty stand-ins for its files, so that /tts takes requests
  fs.writeFileSync(none, 'exports.OfflineTts = { createAsync: async () => ({ sampleRate: 24000, numSpeakers: 1 }) }; exports.GenerationConfig = class {}; exports.OnlineRecognizer = class { createStream() { return { acceptWaveform() {}, hasOption: () => false }; } isReady() { return false; } getResult() { return { text: "", num_trailing_blanks: 0 }; } reset() {} };');
  for (const f of resolveAsr(dir, config.asr).missing ?? []) fs.mkdirSync(f, { recursive: true });
  const model = path.join(dir, config.tts.model);
  for (const f of ['model.onnx', 'voices.bin', 'tokens.txt', 'espeak-ng-data', 'lexicon-us-en.txt', 'lexicon-gb-en.txt', 'lexicon-zh.txt']) fs.mkdirSync(path.join(model, f), { recursive: true });
  fs.writeFileSync(stub, `import { registerHooks } from 'node:module';
registerHooks({ resolve: (s, c, next) => (s === 'sherpa-onnx-node' ? { url: '${pathToFileURL(none).href}', shortCircuit: true } : next(s, c)) });`);
  port = await freePort();
  child = spawn(process.execPath, ['--import', pathToFileURL(stub).href, path.join(root, 'sidecars', 'voice', 'server.mjs')], { env: { ...process.env, JARVIS_VOICE_PORT: String(port), JARVIS_VOICE_MODELS: dir } });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { output += d; });
  await waitFor(() => output.includes('tts ready'), { timeout: 10_000 });
});
after(() => { child?.kill(); rmDir(dir); });

const alive = async () => {
  await new Promise((ok) => setTimeout(ok, 100));
  assert.equal(child.exitCode, null, output.slice(-600));
  assert.equal((await request(`http://127.0.0.1:${port}/health`)).status, 200);
};
// A request line as it is, which no client library would send.
const raw = (text) => new Promise((ok) => {
  let got = '';
  const s = net.connect(port, '127.0.0.1', () => s.write(text));
  s.on('data', (d) => { got += d; s.end(); });
  s.on('error', () => {});
  s.on('close', () => ok(got));
});
const send = (route, data) => new Promise((ok) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${route}`);
  ws.on('open', () => { ws.send(data); setTimeout(() => ws.close(), 100); });
  ws.on('error', () => {});
  ws.on('close', ok);
});

test('an address that is no address is answered with 400', async () => {
  assert.match(await raw('GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /^HTTP\/1\.1 400/);
  await alive();
  assert.match(await raw('GET //[ HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'), /^HTTP\/1\.1 400/);
  await alive();
});

for (const [route, size] of [['/tts', 1 << 17], ['/asr', 3 << 19]]) {
  test(`a frame too large for ${route} closes that connection only`, async () => {
    await send(route, Buffer.alloc(size));
    await alive();
  });
}

test('a speak request that is no speak request is passed over', async () => {
  for (const data of ['null', '{"type":"speak","text":{"toString":1}}', '{"type":"speak","text":"hi","speed":{"valueOf":1,"toString":1}}']) {
    await send('/tts', data);
    await alive();
  }
});

test('the answer to a flush carries its number, so a late one can be told apart', async () => {
  const got = await new Promise((ok, no) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/asr`);
    ws.on('error', no);
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'ready') ws.send('{"type":"flush","id":7}'); else { ws.close(); ok(m); } });
  });
  assert.deepEqual(got, { type: 'final', text: '', id: 7 });
});
