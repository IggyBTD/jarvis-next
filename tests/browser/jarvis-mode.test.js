// Jarvis Mode in real Chrome with a fake microphone, against the fake model and a fake voice service: in and out with the wave, press and
// hold to talk, the captions, stop, typing, a refused microphone, a voice service that is off, an approval on top, one conversation with
// the chat, a reload. SHOTS_DIR=<folder> writes pictures.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor as wait } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';
import { createVoice } from '../../server/voice/session.js';
import { createVad } from '../../server/voice/engines.js';
import { isGreeting } from '../../src/core/greetings.js';

const VITE_PORT = 5183, SHOTS = process.env.SHOTS_DIR;
let rig, api, vite, browser, ctx, page;
const errors = [], frames = [], turns = [];
const svc = { up: true, tts: true, heard: 'what is the volume', ms: 700 };
const waitFor = (fn) => wait(fn, { timeout: 8000, step: 30 });
const tone = (ms) => { const b = Buffer.alloc(24 * ms * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / 9) * 9000 * (0.6 + 0.4 * Math.sin(i / 2400))), i * 2); return b; };

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); f['voice.json'].enabled = true; } });
  rig.model.native.loaded.set('ternary-bonsai-2.5-27b', 98304);
  const run = rig.orchestrator.runTurn;
  rig.orchestrator.runTurn = (a) => { turns.push(a); return run(a); };
  const voice = createVoice({ voiceCfg: rig.cfg.voice, vad: createVad(rig.cfg.voice.vad), targetState: rig.target, orchestrator: rig.orchestrator, labelOf: (id) => id,
    ready: async () => svc.up,
    stt: async () => { if (!svc.up) throw new Error('down'); return { text: svc.heard, language: 'en' }; },
    tts: async () => { if (!svc.up || !svc.tts) throw new Error('down'); return tone(svc.ms); },
    send: (c, o) => c.ws.send(JSON.stringify(o)), sendBinary: (c, b) => c.ws.send(b) });
  api = await startApi(rig, { voice });
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true, hmr: false }, logLevel: 'error' }); await vite.listen();
  const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  browser = await chromium.launch({ channel: 'chrome', headless: true, args }).catch(() => chromium.launch({ headless: true, args }));
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', permissions: ['microphone'] });
  page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('websocket', (ws) => ws.on('framesent', (f) => frames.push(typeof f.payload === 'string' ? JSON.parse(f.payload) : { type: 'audio' })));
  await page.addInitScript(([url, token]) => {
    localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token }));
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.mic = { open: 0, refuse: '' };
    navigator.mediaDevices.getUserMedia = async (c) => { if (window.mic.refuse) throw new DOMException('Permission denied', window.mic.refuse); window.mic.open += 1; const s = await ask(c); window.mic.stream = s; return s; };
  }, [api.wsUrl, api.uiToken]);
  await page.goto(`http://localhost:${VITE_PORT}/index.html`);
  await page.waitForSelector('#target-switch:not([hidden])');
});
after(async () => { await browser?.close(); await vite?.close(); await api?.close(); await rig?.close(); });
beforeEach(() => { Object.assign(svc, { up: true, tts: true, heard: 'what is the volume', ms: 700 }); });

const on = () => page.evaluate(() => document.body.dataset.page === 'jarvis');
const landed = () => waitFor(() => page.evaluate(() => !document.querySelector('.jw-overlay')));
const enter = async () => { if (!await on()) { await page.keyboard.press('Control+Shift+J'); await waitFor(on); } await landed(); };
const leave = async () => { if (await on()) { await page.keyboard.press('Escape'); await waitFor(async () => !await on()); } await landed(); };
const word = () => page.textContent('#jm-state');
const caption = () => page.textContent('#jm-caption');
const sent = (type) => frames.filter((f) => f.type === type);
const quiet = () => waitFor(async () => await word() === 'Ready');
const shot = async (n, p = page) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${n}.png`) }); };
const chat = () => page.evaluate(() => [...document.querySelectorAll('#chat-output .chat-line:is(.user, .assistant)')].map((l) => l.querySelector('.chat-text').textContent.trim()));

test('in by the button, the shortcut and /jarvis; out by Esc, the button and the shortcut; the wave plays both ways', async () => {
  assert.equal(await on(), false);
  const wave = () => page.evaluate(() => document.querySelectorAll('.jw-overlay').length);
  await page.click('.mode-btn[data-page="jarvis"]');
  assert.equal(await wave(), 1);
  await waitFor(on); // going in, the switch comes with the wave's first frame
  if (SHOTS) { await page.waitForTimeout(850); await shot('wave-in'); }
  await landed();
  for (const s of ['#sidebar', '#composer-card', '#workspace']) assert.equal(await page.isVisible(s), false, s);
  assert.equal(await word(), 'Ready');
  assert.ok(isGreeting(await caption()), await caption());
  assert.equal(await page.evaluate(() => window.mic.open), 0, 'the microphone does not open with the page');
  await page.waitForTimeout(300); await shot('idle');
  await page.keyboard.press('Escape');
  assert.equal(await on(), false);
  assert.equal(await wave(), 1);
  if (SHOTS) { await page.waitForTimeout(850); await shot('wave-out'); }
  await landed();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'hud-chat-input');
  await page.keyboard.press('Control+Shift+J'); await waitFor(on); await landed();
  await page.click('#jm-back'); assert.equal(await on(), false); await landed();
  await page.keyboard.press('Control+Shift+J'); await page.keyboard.press('Control+Shift+J'); assert.equal(await on(), false); await landed();
  await page.fill('#hud-chat-input', '/jarvis'); await page.keyboard.press('Enter'); await waitFor(on); await landed();
  await leave();
  await page.click('#new-chat');
});

test('everything is centred, from 960x600 to 2560x1440, and nothing lies on anything else', async () => {
  await enter();
  await page.evaluate(async () => (await import('/src/core/telemetry-view.js')).ingestTelemetry({ CPU_Load: 23, GPU_Compute_Load: 61, GPU_VRAM_Usage: 13.4, GPU_VRAM_Total: 16 }, true));
  await waitFor(async () => /Processor23%Graphics61%Video memory13\.4 GB/.test(await page.textContent('#jm-pc')));
  assert.equal(await page.locator('.jm-ring line[data-gone]').count(), new Date().getMinutes() + 1);
  for (const [width, height] of [[960, 600], [1440, 900], [1920, 1080], [2560, 1440]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(80);
    const m = await page.evaluate(() => {
      const mid = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
      const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height }; };
      const orb = document.querySelector('.jm-sphere');
      return { orb: mid('.jm-sphere'), notch: mid('.jm-notch')[0], talk: mid('#jm-talk')[0], cap: mid('#jm-caption')[0], sphere: orb.getBoundingClientRect().width * 0.34, sharp: orb.width / orb.getBoundingClientRect().width, caption: box('#jm-caption'), bar: box('.jm-bar') };
    });
    assert.ok(Math.abs(m.orb[0] - width / 2) < 1 && Math.abs(m.orb[1] - height / 2) < 1, `${m.orb} at ${width}x${height}`);
    for (const k of ['notch', 'talk', 'cap']) assert.ok(Math.abs(m[k] - width / 2) < 1, `${k} ${m[k]}`);
    const share = m.sphere / Math.min(width, height);
    assert.ok(share > 0.28 && share < 0.36, `sphere ${share}`);
    assert.ok(m.sharp > 0.98, 'as many pixels as the screen has');
    assert.ok(m.caption.top > height / 2 + m.sphere / 2 && m.caption.bottom <= m.bar.top, JSON.stringify(m));
    assert.ok(m.bar.bottom < height);
    const hit = await page.evaluate(() => { const b = ['.jm-tl', '.jm-tr', '.jm-bl', '.jm-br', '.jm-ring', '.jm-notch', '#jm-caption span', '.jm-bar', '.jm-tip'].map((s) => [s, document.querySelector(s).getBoundingClientRect()]); return b.flatMap(([x, p], i) => b.slice(i + 1).filter(([, q]) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom).map(([y]) => `${x} on ${y}`)); });
    assert.deepEqual(hit, [], `${width}x${height}`);
    // the corners: one grid of lines, the hint on one of them, and larger words on a large window
    const c = await page.evaluate(() => { const at = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.left, r.right].map(Math.round); }; return { model: at('.jm-bl dt'), target: at('#jm-target'), word: at('.jm-br dt'), chat: at('#jm-chat'), tip: at('.jm-tip'), clock: at('#jm-clock'), pc: at('#jm-pc'), size: [...['.jm-bl', '.jm-br', '.jm-tr', '.jm-tip', '#jm-date']].map((s) => getComputedStyle(document.querySelector(s)).fontSize) }; });
    assert.deepEqual([c.word[0], c.chat[0]], [c.model[0], c.target[0]], `lines at ${width}x${height}`);
    assert.ok([c.model[0], c.target[0]].includes(c.tip[0]), `the hint line is on a line of the corners: ${JSON.stringify(c)}`);
    assert.equal(c.clock[1], c.model[1]); assert.equal(c.pc[2], c.chat[2]); assert.equal(width - c.chat[2], c.model[1]);
    assert.deepEqual([...new Set(c.size)], [height >= 1200 ? '16px' : '13px']);
    await shot(`idle-${width}x${height}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('the readings: video memory and graphics keep the accent however full they are; the processor warns and turns red', async () => {
  await enter();
  const bars = async (cpu, gpu, vram) => {
    await page.evaluate(async ([c, g, v]) => (await import('/src/core/telemetry-view.js')).ingestTelemetry({ CPU_Load: c, GPU_Compute_Load: g, GPU_VRAM_Usage: v, GPU_VRAM_Total: 16 }, true), [cpu, gpu, vram]);
    await waitFor(async () => (await page.textContent('#jm-pc')).startsWith(`Processor${cpu}%`));
    return page.evaluate(() => { const probe = document.body.appendChild(document.createElement('i')), name = (c) => ['accent-mid', 'warm', 'danger'].find((t) => { probe.style.color = `var(--${t})`; return getComputedStyle(probe).color === c; }); const out = [...document.querySelectorAll('#jm-pc dd')].map((d) => name(getComputedStyle(d, '::after').backgroundColor)); probe.remove(); return out; });
  };
  assert.deepEqual(await bars(20, 20, 4), ['accent-mid', 'accent-mid', 'accent-mid']);
  assert.deepEqual(await bars(80, 80, 13), ['warm', 'accent-mid', 'accent-mid']);
  assert.deepEqual(await bars(96, 100, 15.9), ['danger', 'accent-mid', 'accent-mid']); await shot('readings');
  await bars(23, 61, 13.4);
});

test('worst case: long names, all services down, the typing line, a long caption and the app zoomed in: still nothing on anything else', async () => {
  await enter();
  const hits = () => page.evaluate(() => { const b = ['.jm-tl', '.jm-tr', '.jm-bl', '.jm-br', '.jm-ring', '.jm-notch', '#jm-services', '#jm-status', '#jm-caption span', '#jm-keys', '#jm-talk', '#jm-line', '#jm-back', '#jm-stop', '.jm-tip'].map((s) => [s, document.querySelector(s).getBoundingClientRect()]).filter(([, r]) => r.width); return [...b.flatMap(([x, p], i) => b.slice(i + 1).filter(([, q]) => p.left < q.right - 0.5 && q.left < p.right - 0.5 && p.top < q.bottom - 0.5 && q.top < p.bottom - 0.5).map(([y]) => `${x} on ${y}`)), ...b.filter(([, r]) => r.left < 0 || r.right > innerWidth || r.bottom > innerHeight).map(([x]) => `${x} is cut off`), ...b.filter(([x, r]) => /^#jm-(keys|talk|back|stop)$/.test(x) && r.height < 24).map(([x]) => `${x} is small`)]; });
  const kept = await page.evaluate(async () => { const s = await import('/src/core/service-status.js'); const was = s.getServices(); for (const x of was) s.reportService(x.id, x.id === 'sensors' ? 'error' : 'ok'); return [was, document.getElementById('chat-title').textContent, document.getElementById('model-chip-label').textContent]; });
  await waitFor(async () => await page.locator('#jm-services .svc[data-state="error"]').textContent() === 'Sensors not answering');
  await shot('service-one');
  const long = () => page.evaluate(async () => { const s = await import('/src/core/service-status.js'); for (const x of s.getServices()) s.reportService(x.id, 'error'); document.getElementById('chat-title').textContent = 'Donaudampfschifffahrtsgesellschaftskapitaen '.repeat(4); document.getElementById('model-chip-label').textContent = 'Qwen 3.8 27B Abliterated '.repeat(3); }); // again on every look: the app writes the true ones when it hears from the server
  try {
    for (const typing of [false, true]) {
      if (typing) await page.click('#jm-keys');
      for (const [width, height, zoom] of [[960, 600, 1], [1100, 720, 1], [1280, 721, 1], [1366, 768, 1], [1440, 900, 1], [2560, 1200, 1], [2560, 1319, 1], [2560, 1440, 1], [1440, 900, 1.3], [2560, 1440, 1.3], [1920, 1200, 2], [2560, 1440, 2]]) {
        await page.setViewportSize({ width, height });
        await page.evaluate((z) => { document.documentElement.style.zoom = String(z); }, zoom);
        await waitFor(async () => { await long(); return await page.locator('#jm-services .svc[data-state="error"]').count() === 4 && /Abliterated Qwen/.test(await page.textContent('#jm-model')) && /^Donau/.test(await page.textContent('#jm-chat')); });
        await page.evaluate(() => { document.getElementById('jm-stop').hidden = false; document.getElementById('page-jarvis').toggleAttribute('data-working', true); document.querySelector('#jm-status span').textContent = 'Reading a file with a very long name that goes on and on, and then on '.repeat(3); document.getElementById('jm-caption').dataset.who = 'jarvis'; document.querySelector('#jm-caption span').textContent = 'A sentence that is far too long for two lines of any window. '.repeat(12); });
        assert.deepEqual(await hits(), [], `${width}x${height} zoom ${zoom} ${typing ? 'typing' : ''}`);
        await shot(`worst-${width}x${height}-z${zoom}${typing ? '-typing' : ''}`);
      }
    }
    assert.match(await page.textContent('.jm-tip'), /^Enter send Esc close$/);
  } finally {
    await page.evaluate(async ([was, title, model]) => { document.getElementById('page-jarvis').removeAttribute('data-working'); document.documentElement.style.zoom = ''; const s = await import('/src/core/service-status.js'); for (const x of was) s.reportService(x.id, x.state === 'waiting' || x.state === 'off' ? 'idle' : x.state, x.detail); document.getElementById('chat-title').textContent = title; document.getElementById('model-chip-label').textContent = model; document.getElementById('jm-stop').hidden = true; }, kept);
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.keyboard.press('Escape');
  assert.match(await page.textContent('.jm-tip'), /^Space talk Esc back$/);
});

test('a small window zoomed in keeps its sphere and a field to type in; a reply being written does not blink', async () => {
  if (!await on()) await enter();
  const size = page.viewportSize();
  await page.setViewportSize({ width: 960, height: 600 });
  await page.click('#jm-keys');
  for (const zoom of [1.5, 2]) {
    const m = await page.evaluate(async (z) => { document.documentElement.style.zoom = z; await new Promise((r) => setTimeout(r, 200)); const w = (s) => document.querySelector(s).getBoundingClientRect(); return { ring: w('.jm-ring').width / z, field: w('#jm-text').width / z, clear: w('#jm-line').right <= w('#jm-back').left }; }, zoom);
    assert.ok(m.ring >= 96 && m.field >= 150 && m.clear, JSON.stringify({ zoom, ...m })); await shot(`small-zoom-${zoom}`);
  }
  await page.evaluate(() => { document.documentElement.style.zoom = ''; }); await page.keyboard.press('Escape'); await page.setViewportSize(size);
  const fades = await page.evaluate(async () => { let n = 0; const span = document.querySelector('#jm-caption span'), real = span.animate; span.animate = function (...a) { n += 1; return real.apply(this, a); };
    const words = 'You have three new messages and the first of them is from the bank'.split(' ');
    for (let i = 1; i <= words.length; i++) document.dispatchEvent(new CustomEvent('jarvis:line', { detail: { role: 'assistant', text: words.slice(0, i).join(' '), done: i === words.length } }));
    delete span.animate; return n; });
  assert.ok(fades <= 1, `${fades} fades`);
});

test('press to start, press again to send; the caption shows what was heard, then the reply as it is spoken; the chat has both', async () => {
  await enter();
  frames.length = 0; turns.length = 0;
  rig.model.script({ content: 'The volume is at thirty percent, sir. Shall I turn it up?', chunk: 6, delayMs: 20 });
  await page.click('#jm-talk');
  await waitFor(async () => await word() === 'Listening');
  assert.equal(await page.getAttribute('#jm-talk', 'aria-pressed'), 'true');
  assert.equal(await caption(), 'Press again to send');
  assert.match(await page.textContent('.jm-tip'), /^Space send Esc back$/);
  await page.waitForTimeout(500); await shot('listening');
  await page.click('#jm-talk');
  await waitFor(async () => await caption() === 'what is the volume');
  await waitFor(async () => await word() === 'Speaking');
  await waitFor(async () => await caption() === 'The volume is at thirty percent, sir.');
  await page.waitForTimeout(150); await shot('speaking');
  await waitFor(async () => await caption() === 'Shall I turn it up?');
  await quiet();
  assert.equal(sent('voice.start').length, 1); assert.equal(sent('voice.stop').length, 1); assert.ok(sent('audio').length > 5);
  assert.equal(turns[0].source, 'voice', 'what is spoken stays marked as spoken for the policy');
  assert.equal(turns[0].convId, await page.evaluate(() => localStorage.getItem('jarvis.server.conv')));
  await waitFor(() => page.evaluate(() => window.mic.stream.getTracks().every((t) => t.readyState === 'ended'))); // closed when nobody talks
  await leave();
  assert.deepEqual(await chat(), ['what is the volume', 'The volume is at thirty percent, sir. Shall I turn it up?']);
  await shot('back-in-chat');
});

test('hold to talk with the mouse and with Space; Enter on the button is press and press again', async () => {
  await enter();
  frames.length = 0;
  svc.heard = 'by mouse'; rig.model.script({ content: 'One.' });
  await page.hover('#jm-talk'); await page.mouse.down();
  await waitFor(() => page.evaluate(() => getComputedStyle(document.getElementById('jm-talk')).transform === 'matrix(0.94, 0, 0, 0.94, 0, 0)')); // it gives under the finger, before the microphone is open
  await waitFor(async () => await word() === 'Listening');
  assert.equal(await caption(), 'Let go to send');
  await page.waitForTimeout(450); await page.mouse.up();
  await waitFor(async () => await caption() === 'by mouse' || await caption() === 'One.'); await waitFor(async () => await caption() === 'One.'); await quiet();
  svc.heard = 'by space'; rig.model.script({ content: 'Two.' });
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.down('Space'); await waitFor(async () => await word() === 'Listening'); await page.waitForTimeout(450); await page.keyboard.up('Space');
  await waitFor(async () => await caption() === 'Two.'); await quiet();
  svc.heard = 'by enter'; rig.model.script({ content: 'Three.' });
  await page.focus('#jm-talk'); await page.keyboard.press('Enter'); await waitFor(async () => await word() === 'Listening'); await page.waitForTimeout(300); await page.keyboard.press('Enter');
  await waitFor(async () => await caption() === 'Three.'); await quiet();
  assert.equal(sent('voice.start').length, 3); assert.equal(sent('voice.stop').length, 3);
});

test('stop ends the reply being written, and the speech', async () => {
  await enter();
  rig.model.script({ content: 'A very long answer that goes on and on. '.repeat(40), delayMs: 40 });
  assert.equal(await page.isVisible('#jm-stop'), false);
  await page.click('#jm-talk'); await waitFor(async () => await word() === 'Listening'); await page.waitForTimeout(300); await page.click('#jm-talk');
  await page.waitForSelector('#jm-stop:not([hidden])');
  await page.click('#jm-stop');
  await quiet();
  assert.equal(await page.isVisible('#jm-stop'), false);
  svc.ms = 4000; rig.model.script({ content: 'This takes a while to say.' });
  await page.click('#jm-talk'); await waitFor(async () => await word() === 'Listening'); await page.waitForTimeout(300); await page.click('#jm-talk');
  await waitFor(async () => await caption() === 'This takes a while to say.' && await word() === 'Speaking');
  await page.click('#jm-stop');
  await waitFor(async () => await word() === 'Ready');
});

test('typing: one slim line; the reply is spoken as well; Esc closes the line first', async () => {
  await enter();
  turns.length = 0;
  await page.click('#jm-keys');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'jm-text');
  assert.equal(await page.isVisible('#jm-talk'), false);
  rig.model.script({ content: 'Good evening, sir.', delayMs: 30 });
  await page.keyboard.type('good evening jarvis'); await shot('typing');
  await page.keyboard.press('Enter');
  await waitFor(async () => await word() === 'Speaking');
  await waitFor(async () => await caption() === 'Good evening, sir.');
  assert.deepEqual([turns[0].text, turns[0].source, turns[0].voiceMode], ['good evening jarvis', 'user', true]);
  assert.equal(await page.inputValue('#jm-text'), '');
  await quiet();
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#jm-line'), false); assert.equal(await on(), true);
});

test('a refused or missing microphone is said plainly, and nothing is sent', async () => {
  await enter();
  await page.waitForTimeout(1600); // the microphone of the last talk is closed
  frames.length = 0;
  for (const [name, says] of [['NotAllowedError', /microphone is blocked\. Allow it/], ['NotFoundError', /No microphone was found/]]) {
    await page.evaluate((n) => { window.mic.refuse = n; }, name);
    await page.click('#jm-talk');
    await waitFor(async () => says.test(await caption()));
    await waitFor(async () => await word() === 'Ready');
    await shot(`mic-${name}`);
  }
  await page.evaluate(() => { window.mic.refuse = ''; });
  assert.equal(sent('voice.start').length, 0);
});

test('the voice service is off: said while the person begins to talk; a typed reply is still shown', async () => {
  await enter();
  svc.up = false;
  await page.click('#jm-talk');
  await waitFor(async () => /voice service on the PC is off.*npm run voice/.test(await caption()));
  assert.equal(await page.getAttribute('#jm-talk', 'aria-pressed'), 'false');
  await waitFor(() => page.evaluate(() => document.querySelectorAll('#jm-services .svc[data-state="error"]').length === 1));
  await shot('voice-off');
  // without a voice the words are followed as they are written: the newest ones in view, the beginning once it is done
  rig.model.script({ content: 'First words. '.repeat(30) + 'Last words.', delayMs: 8 });
  await page.click('#jm-keys'); await page.keyboard.type('tell me more'); await page.keyboard.press('Enter');
  await waitFor(async () => (await caption()).length > 220);
  const inView = () => page.evaluate(() => { const b = document.getElementById('jm-caption').getBoundingClientRect(), t = document.querySelector('#jm-caption span').getBoundingClientRect(); return [t.bottom <= b.bottom + 1, t.top < b.top]; });
  assert.deepEqual(await inView(), [true, true]);
  await shot('writing');
  await quiet(); assert.deepEqual(await inView(), [true, false]);
  await page.keyboard.press('Escape');
  rig.model.script({ content: 'Still here, sir.' });
  await page.click('#jm-keys'); await page.keyboard.type('are you there'); await page.keyboard.press('Enter');
  await waitFor(async () => await caption() === 'Still here, sir.');
  await waitFor(async () => /not spoken/.test(await page.textContent('#toast')));
  await page.keyboard.press('Escape');
});

test('an approval opens on top; Esc there is Deny and does not leave the mode', async () => {
  await enter();
  rig.model.script({ toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] }, { content: 'Left open, sir.' });
  svc.heard = 'close notes';
  await page.click('#jm-talk'); await waitFor(async () => await word() === 'Listening'); await page.waitForTimeout(300); await page.click('#jm-talk');
  await page.waitForSelector('#gate-dialog[open]');
  await page.waitForTimeout(300); await shot('approval');
  const top = await page.evaluate(() => { const r = document.getElementById('gate-approve').getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).id; });
  assert.equal(top, 'gate-approve');
  await page.keyboard.press('Escape');
  await waitFor(async () => await caption() === 'Left open, sir.');
  assert.equal(await on(), true);
  await quiet();
});

test('leaving while the microphone is on throws the words away and closes it; an artifact does not pull the person out', async () => {
  await enter();
  await page.click('#jm-talk'); await waitFor(async () => await word() === 'Listening');
  turns.length = 0; frames.length = 0;
  await leave();
  assert.deepEqual(sent('voice.stop').at(-1), { type: 'voice.stop', cancel: true });
  await waitFor(() => page.evaluate(() => window.mic.stream.getTracks().every((t) => t.readyState === 'ended')));
  assert.equal(turns.length, 0);
  await enter();
  rig.model.script({ content: '<jarvis-artifact id="note" type="document" title="A note"># Hi</jarvis-artifact>' });
  svc.heard = 'write a note';
  await page.click('#jm-talk'); await waitFor(async () => await word() === 'Listening'); await page.waitForTimeout(300); await page.click('#jm-talk');
  await waitFor(async () => (await page.locator('#chat-output .artifact-card').count()) === 1);
  await page.waitForTimeout(200);
  assert.equal(await on(), true);
  await quiet();
});

test('it works for a new chat, and a reload comes back to the chat with the microphone off', async () => {
  await leave();
  await page.click('#new-chat'); await waitFor(async () => (await chat()).length === 0);
  await enter();
  svc.heard = 'hello again'; rig.model.script({ content: 'Welcome back, sir.' });
  await page.click('#jm-talk'); await waitFor(async () => await word() === 'Listening'); await page.waitForTimeout(300); await page.click('#jm-talk');
  await waitFor(async () => await caption() === 'Welcome back, sir.');
  await page.reload();
  await page.waitForSelector('#target-switch:not([hidden])');
  assert.equal(await on(), false);
  assert.equal(await page.evaluate(() => window.mic.open), 0);
  await waitFor(async () => (await chat()).join('|') === 'hello again|Welcome back, sir.');
});

test('light, reduced motion, forced colours, keyboard only', async () => {
  await enter();
  await page.emulateMedia({ colorScheme: 'light' }); await page.waitForTimeout(2200); await shot('light');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const picture = () => page.evaluate(() => document.querySelector('.jm-sphere').toDataURL().length);
  await page.waitForTimeout(100); const still = await picture(); await page.waitForTimeout(300);
  assert.equal(await picture(), still, 'the sphere rests');
  await page.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'active' }); await page.waitForTimeout(100); await shot('forced');
  await page.emulateMedia({ forcedColors: 'none' });
  await page.evaluate(() => document.getElementById('page-jarvis').focus());
  const order = [];
  for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => document.activeElement.id)); }
  assert.deepEqual(order, ['jm-keys', 'jm-talk', 'jm-back']);
  await leave();
});

test('the classic design has it too', async () => {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`classic: ${e.message}`));
  await p.goto(`http://localhost:${VITE_PORT}/classic.html`);
  await p.click('.mode-btn[data-page="jarvis"]');
  await p.waitForFunction(() => document.body.dataset.page === 'jarvis' && !document.querySelector('.jw-overlay'));
  await p.waitForTimeout(400); await shot('classic', p);
  assert.equal(await p.isVisible('#jm-talk'), true);
  await p.close();
});

test('without the server: the same buttons, with no voice service the person is told, replies are shown, and a request floats on top', async () => {
  const p = await (await browser.newContext({ viewport: { width: 1200, height: 800 }, colorScheme: 'dark', permissions: ['microphone'] })).newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errors.push(`local: ${e.message}`));
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, key = 'ternary-bonsai-2.5-27b';
  await p.route('http://localhost:1234/**', (r) => { // a stand-in for LM Studio: the real one is never asked
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    if (!r.request().url().endsWith('/v1/chat/completions')) return r.fulfill({ headers, json: { data: [], models: [{ key, type: 'llm', max_context_length: 40960, loaded_instances: [{ id: key, config: { context_length: 40960 } }] }] } });
    return r.fulfill({ headers: { ...headers, 'Content-Type': 'text/event-stream' }, body: 'data: {"choices":[{"delta":{"content":"At your service, sir. As ever."}}]}\n\ndata: [DONE]\n\n' });
  });
  await p.addInitScript(() => localStorage.setItem('jarvis.voice.port', '18799')); // nobody listens there
  await p.goto(`http://localhost:${VITE_PORT}/index.html`); await p.waitForSelector('#jm-talk', { state: 'attached' });
  await p.keyboard.press('Control+Shift+J'); await p.waitForFunction(() => document.body.dataset.page === 'jarvis' && !document.querySelector('.jw-overlay'));
  const cap = () => p.textContent('#jm-caption');
  await p.click('#jm-talk');
  await waitFor(async () => /Voice is off: .*npm run voice/.test(await cap()));
  assert.equal(await p.getAttribute('#jm-talk', 'aria-pressed'), 'false');
  await p.click('#jm-keys'); await p.keyboard.type('are you there'); await p.keyboard.press('Enter');
  await waitFor(async () => await cap() === 'At your service, sir. As ever.');
  await waitFor(async () => /npm run voice/.test(await p.textContent('#toast')));
  await p.keyboard.press('Escape');
  const answer = p.evaluate(async () => { // what chat-ui.js does when an action needs a yes
    const { approvalCard } = await import('/src/core/tool-cards.js');
    const card = approvalCard({ name: 'run_command', args: { command: 'dir' } });
    document.getElementById('chat-output').append(card.el);
    document.dispatchEvent(new CustomEvent('jarvis:approval', { detail: { el: card.el } }));
    return card.answer;
  });
  await p.waitForSelector('#page-jarvis .cli-float-panel.approval');
  await p.waitForTimeout(300); await shot('approval-local', p);
  await p.click('.cli-float-panel.approval .cli-act.deny');
  assert.equal(await answer, 'deny');
  await p.keyboard.press('Escape'); await p.waitForFunction(() => document.body.dataset.page === 'chat');
  assert.equal(await p.locator('#page-chat #cli-float').count(), 1);
  await p.context().close();
});

test('a press sends a ripple that fades out before the canvas ends: its edge is never seen', async () => {
  if (!await on()) await enter();
  const b = await page.locator('.jm-sphere').boundingBox();
  for (const [x, y] of [[0.5, 0.5], [0.15, 0.75], [0.85, 0.2]]) {
    await page.mouse.click(b.x + b.width * x, b.y + b.height * y);
    let edge = 0, ring = 0;
    for (let k = 0; k < 8; k++) {
      await page.waitForTimeout(90); if (k === 3) await shot(`ripple-${x}`);
      const [e, r] = await page.evaluate(() => { const c = document.querySelector('.jm-sphere'), g = c.getContext('2d'), n = c.width, top = (d) => { let m = 0; for (let i = 3; i < d.length; i += 4) m = Math.max(m, d[i]); return m; }; return [Math.max(...[[0, 0, n, 2], [0, n - 2, n, 2], [0, 0, 2, n], [n - 2, 0, 2, n]].map((q) => top(g.getImageData(...q).data))), top(g.getImageData(0, Math.round(n * 0.2), n, 2).data)]; });
      edge = Math.max(edge, e); ring = Math.max(ring, r);
    }
    assert.ok(edge <= 2, `edge alpha ${edge}`); assert.ok(ring > 2, 'the ripple itself is there');
  }
});

test('leaving: the speech page keeps moving and keeps its look until the wave has passed, then its loop stops for good', async () => {
  await leave();
  await page.click('#new-chat');
  await page.evaluate(() => { // the pictures asked for by the mesh's loop, and nobody else's
    const raf = window.requestAnimationFrame.bind(window);
    window.meshFrames = 0;
    window.requestAnimationFrame = (fn) => { if (new Error().stack.includes('node-mesh.js')) window.meshFrames += 1; return raf(fn); };
  });
  const picture = () => page.evaluate(() => document.querySelector('canvas.jm-sphere').toDataURL());
  const moves = async () => { const seen = []; for (let i = 0; i < 4; i++) { await page.waitForTimeout(250); seen.push(await picture()); } return new Set(seen).size; };
  const stopped = async () => { const a = await picture(); await page.waitForTimeout(300); return await picture() === a; };
  await enter();
  await page.click('#jm-keys');
  await page.click('#jm-back');
  assert.equal(await moves(), 4, 'under the wave');
  assert.deepEqual([await page.isVisible('#jm-line'), await page.isVisible('#jm-talk')], [true, false], 'the page being left does not change');
  await landed(); await page.waitForTimeout(900);
  assert.equal(await stopped(), true, 'after the wave');
  await enter();
  assert.deepEqual([await page.isVisible('#jm-line'), await page.isVisible('#jm-talk')], [false, true], 'and is tidy the next time');
  // a second switch during the sweep
  await page.keyboard.press('Escape'); await page.waitForTimeout(300); await page.keyboard.press('Control+Shift+J'); await page.waitForTimeout(100); await page.keyboard.press('Escape');
  assert.equal(await moves(), 4, 'left again during a sweep');
  await landed(); await page.waitForTimeout(900);
  assert.equal(await stopped(), true);
  // on a chat with words in it nothing turns: the loop itself has ended
  rig.model.script({ content: 'Noted, sir.' });
  await page.fill('#hud-chat-input', 'note this'); await page.keyboard.press('Enter');
  await waitFor(async () => (await chat()).includes('Noted, sir.'));
  await enter(); await leave(); await page.waitForTimeout(1500);
  const n = await page.evaluate(() => window.meshFrames);
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.meshFrames), n, 'no more pictures are asked for');
  assert.ok(n > 0, 'the count works');
});

test('no errors in the page', () => assert.deepEqual(errors, []));
