// The interface in server mode, in real Chrome through Playwright, against the fake model and fake agents: connection, the
// target switcher and tag, streaming with a PC/Mac tag, tool lines, the approval dialog (focus, Esc, Approve), the Server tab,
// the offline state with nothing silently run locally. Screenshots go to docs/ui-shots/. Run alone: npm run test:browser.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { makeRig, startApi } from '../rig.js';
import { waitFor } from '../helpers.js';
import { ROOT } from '../../server/core/config.js';

const VITE_PORT = 5199;
const SHOTS = path.join(ROOT, 'docs', 'ui-shots');
let rig; let api; let vite; let browser; let page; const errors = [];

before(async () => {
  rig = await makeRig({ enableAll: true, edit: (f) => { f['machines.json'].server.origins.push(`http://localhost:${VITE_PORT}`); } });
  rig.model.native.loaded.set('ternary-bonsai-2.5-27b', 98304); // the chip's dot means loaded on the PC, not just downloaded
  api = await startApi(rig);
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), server: { port: VITE_PORT, strictPort: true }, logLevel: 'error' });
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['warning', 'error'].includes(m.type()) && /jarvis/.test(m.text())) console.log('[page]', m.text()); });
  await page.addInitScript(([url, token]) => { localStorage.setItem('jarvis.server', JSON.stringify({ enabled: true, url, token })); localStorage.setItem('jarvis.theme', 'dark'); }, [api.wsUrl, api.uiToken]);
  await page.goto(`http://localhost:${VITE_PORT}`);
  await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
});

after(async () => {
  await browser?.close();
  await vite?.close();
  await api?.close();
  await rig?.close();
});

// the stop button exists only while a message is with the model: wait for the previous turn to end before typing
const send = async (text) => { await page.waitForSelector('#dock-stop', { state: 'hidden' }); await page.fill('#hud-chat-input', text); await page.keyboard.press('Enter'); };
const lastLine = (sel) => page.locator(`#chat-output ${sel}`).last();

test('connects, shows the switcher with the PC active and both computers reachable', async () => {
  await waitFor(async () => (await page.getAttribute('#target-switch button[data-target="pc"]', 'data-online')) === 'true');
  assert.equal(await page.getAttribute('#target-switch button[data-target="pc"]', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('#target-switch button[data-target="mac"]', 'data-online'), 'true');
  assert.equal(await page.locator('#target-tag').count(), 0, 'the computer is named in the sidebar only');
  assert.equal(await page.getAttribute('#target-switch', 'data-link'), 'on');
});

test('the model chip and the context meter come from the server, not from an LM Studio on this computer', async () => {
  await waitFor(async () => (await page.textContent('#model-chip-label')).trim() === 'Bonsai 2.5');
  assert.equal(await page.isDisabled('#model-chip'), false);
  assert.equal(await page.getAttribute('#model-chip', 'data-loaded'), 'yes'); // the dot: this model is loaded on the PC
  assert.equal(await page.locator('#model-menu:not([hidden])').count(), 0);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: 'system' } })));
  await waitFor(async () => /server/.test(await page.textContent('#model-info-body')));
  assert.equal(await page.locator('#model-info-body .model-eject').count(), 0);
  assert.match(await page.textContent('#model-info-body'), new RegExp(rig.cfg.models.modelId.split('/').pop().replace('.', '\\.')));
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: 'server' } })));
});

test('the switcher lists only the ticked models; Settings lists all of them with their full names and a checkbox each', async () => {
  await page.click('#model-chip');
  await waitFor(async () => (await page.locator('#model-server-list button[aria-expanded]:not(#model-claude)').count()) === 1); // the coder model is not one of the three shown by default
  await page.keyboard.press('Escape');
  await page.click('#sidebar [data-page="settings"]');
  await page.click('#set-nav [data-to="models"]');
  await page.waitForSelector('#set-models-list input[type="checkbox"]');
  assert.match(await page.textContent('#set-models-list'), /ternary-bonsai-2\.5-27b[\s\S]*qwen\/qwen3-coder-30b/);
  assert.deepEqual(await page.locator('#set-models-list input').evaluateAll((i) => i.map((x) => x.checked)), [true, false]);
  await page.locator('#set-models-list input').nth(1).check();
  await page.click('.mode-btn[data-page="chat"]');
  await page.click('#model-chip');
  await waitFor(async () => (await page.locator('#model-server-list button[aria-expanded]:not(#model-claude)').count()) === 2);
  await page.keyboard.press('Escape');
});

test('Claude Code is a row in the model menu; picking it makes it the coder on the Code page only, and a local model puts it back', async () => {
  await page.click('.mode-btn[data-page="code"]');
  await page.click('#model-chip');
  await page.click('#model-claude');
  await waitFor(async () => (await page.textContent('#model-chip-label')).trim() === 'Claude Code');
  await page.click('.mode-btn[data-page="chat"]');
  assert.notEqual((await page.textContent('#model-chip-label')).trim(), 'Claude Code'); // chat keeps using the local model
  await page.click('.mode-btn[data-page="code"]');
  assert.equal((await page.textContent('#model-chip-label')).trim(), 'Claude Code');
  await page.click('#model-chip');
  await page.click('#model-server-list button[aria-expanded]:not(#model-claude)');
  await page.click('.menu-load-btn');
  await waitFor(async () => (await page.textContent('#model-chip-label')).trim() !== 'Claude Code');
  await page.click('.mode-btn[data-page="chat"]');
});

test('the permission mode is held by the server: picked in the app, it survives a reload', async () => {
  await page.click('.mode-btn[data-page="code"]');
  await page.click('#mode-chip'); await page.click('#mode-menu [data-mode="accept-edits"]');
  await page.evaluate(() => { try { localStorage.removeItem('jarvis.mode'); } catch { /* none */ } }); // only the server remembers it now
  await page.reload();
  await page.waitForSelector('#target-switch:not([hidden])');
  await page.click('.mode-btn[data-page="code"]');
  await waitFor(async () => (await page.textContent('#mode-chip')).trim() === 'Accept edits');
  await page.click('#mode-chip'); await page.click('#mode-menu [data-mode="auto"]');
  await page.click('.mode-btn[data-page="chat"]');
});

test('the effort level is plain text beside the model name; hovering outlines it, clicking opens the four levels, and the choice is sent with the message', async () => {
  assert.equal((await page.textContent('#effort-chip')).trim(), 'Medium');
  assert.equal(await page.locator('#effort-chip .icon, #model-chip .icon').count(), 0); // no arrows
  const border = (sel) => page.$eval(sel, (e) => getComputedStyle(e).borderTopColor);
  const rest = await border('#effort-chip');
  await page.hover('#effort-chip');
  await waitFor(async () => (await border('#effort-chip')) !== rest); // the border eases in over 150 ms
  await page.click('#effort-chip');
  assert.deepEqual(await page.locator('#effort-menu [data-effort]').evaluateAll((b) => b.map((x) => x.dataset.effort)), ['low', 'medium', 'high', 'max']);
  await page.click('#effort-menu [data-effort="high"]');
  assert.equal((await page.textContent('#effort-chip')).trim(), 'High');
  rig.model.script({ content: 'ok' });
  await send('check effort');
  await waitFor(() => rig.model.requests.some((r) => JSON.stringify(r.body.messages).includes('[Effort: high.')));
  await page.click('#effort-chip'); await page.click('#effort-menu [data-effort="medium"]');
});

test('Thinking: a toggle in the model menu that really turns thinking off for the message', async () => {
  const t = page.locator('#think-btn');
  const { thinking, thinkingMethod } = rig.cfg.models;
  Object.assign(rig.cfg.models, { thinking: { chat: 'effort', tools: 'effort', digest: false, agent: 'none' }, thinkingMethod: 'request_field' });
  try {
    await waitFor(async () => !(await t.isDisabled()), { timeout: 15_000 }); // the next health push
    const ask = async (text) => { rig.model.script({ content: 'ok' }); await send(text); await waitFor(() => rig.model.requests.some((r) => JSON.stringify(r.body.messages.at(-1)).includes(text))); return rig.model.requests.findLast((r) => JSON.stringify(r.body.messages.at(-1)).includes(text)).body.reasoning_effort; };
    await page.click('#model-chip');
    assert.equal(await t.getAttribute('aria-checked'), 'true');
    assert.equal(await ask('thinking is on'), 'medium'); // Medium
    if (await page.isHidden('#model-menu')) await page.click('#model-chip');
    await t.click();
    assert.equal(await t.getAttribute('aria-checked'), 'false');
    assert.equal(await page.isVisible('#model-menu'), true, 'the menu stays open');
    assert.equal(await ask('thinking is off'), 'none');
    // Low never thinks: the toggle says so, and turning it on goes to Medium
    await page.keyboard.press('Escape');
    await page.click('#effort-chip'); await page.click('#effort-menu [data-effort="low"]');
    await page.click('#model-chip');
    assert.equal(await t.getAttribute('aria-checked'), 'false');
    await t.click();
    assert.equal((await page.textContent('#effort-chip')).trim(), 'Medium');
    assert.equal(await t.getAttribute('aria-checked'), 'true');
    await page.keyboard.press('Escape');
  } finally { Object.assign(rig.cfg.models, { thinking, thinkingMethod }); }
});

test('the waiting line says when a thought was cut and asked for again, and no status stays under text already written', async () => {
  const { thinking, thinkingMethod } = rig.cfg.models; // the rig runs with thinking off: switched on for this test, the way the Bonsai profile has it
  Object.assign(rig.cfg.models, { thinking: { chat: 'effort', tools: 'effort', digest: false, agent: 'none' }, thinkingMethod: 'request_field' });
  try {
    // past the Medium budget on the first send; the second is slow to start, so its line can be read
    rig.model.script({ reasoning: 'thinking about it again. '.repeat(1200), chunk: 2000 }, { content: 'Let me look.', toolCalls: [{ name: 'read_file', arguments: { path: 'notes.txt' } }], chunk: 100, delayMs: 700 }, { content: 'The real answer.' });
    await send('think too long');
    await waitFor(async () => (await page.locator('#chat-output .think-label').last().textContent()) === 'Thought too long, writing the answer...');
    assert.match(await page.locator('#chat-output .thought .t-label').last().textContent(), /^Thought for \d+s$/);
    await waitFor(async () => (await lastLine('.chat-line.assistant').textContent()).includes('The real answer.'), { timeout: 15_000 });
    assert.deepEqual((await page.locator('#chat-output .chat-line.assistant .think-label').allTextContents()).filter(Boolean), []);
  } finally { Object.assign(rig.cfg.models, { thinking, thinkingMethod }); }
});

test('the model menu lists the PC\'s models with the loaded one marked; picking one loads it on the PC and renames the chip', async () => {
  rig.model.native.loaded.clear(); rig.model.native.loaded.set('ternary-bonsai-2.5-27b', 98304); rig.model.native.log.length = 0;
  await page.click('#model-chip');
  await page.waitForSelector('#model-server-list button[aria-expanded]:not(#model-claude)');
  assert.equal(await page.locator('#model-menu [data-preset]:visible').count(), 0); // the preset buttons are for the computer's own LM Studio
  const rows = await page.locator('#model-server-list button[aria-expanded]:not(#model-claude)').evaluateAll((bs) => bs.map((b) => ({ name: b.querySelector('.m-name').textContent, loaded: b.dataset.loaded, current: b.getAttribute('aria-current'), sub: b.querySelector('.m-sub').textContent })));
  assert.equal(rows.length, 2);
  const active = rows.find((r) => r.current === 'true');
  assert.equal(active.loaded, 'true');
  assert.match(active.sub, /^active, loaded$/);
  assert.match(rows.find((r) => r.current !== 'true').sub, /^not loaded$/);
  await page.screenshot({ path: path.join(SHOTS, 'server-model-menu.png'), clip: { x: 0, y: 0, width: 520, height: 320 } });
  await page.click('#model-server-list button[aria-expanded]:not(#model-claude)[data-loaded="false"]');
  assert.deepEqual(rig.model.native.log, [], 'picking a row loads nothing');
  assert.equal(await page.textContent('.menu-load-btn'), 'Load');
  await page.click('.menu-load-btn');
  await waitFor(async () => (await page.textContent('#model-chip-label')).trim() === 'Qwen 3 Coder');
  assert.equal(await page.getAttribute('#model-chip', 'data-loaded'), 'yes');
  assert.deepEqual(rig.model.native.log.map((x) => x.path.split('/').pop()), ['unload', 'load']);
  assert.equal(await page.locator('#model-menu:not([hidden])').count(), 0);
});

test('vision: a toggle in the model menu, only for the model that has it; off reloads it without vision and with more context by itself', async () => {
  const native = rig.model.native;
  native.installed.add('ternary-bonsai-2.5-27b-text'); native.vision.add('ternary-bonsai-2.5-27b'); // LM Studio lists the vision model and its text-only twin
  native.log.length = 0;
  const loads = () => native.log.filter((x) => x.path.endsWith('/load')).map((x) => `${x.body.model} ${x.body.context_length}`);
  const eye = page.locator('#dock-vision');
  const flip = async () => { await page.click('#model-chip'); await waitFor(async () => !(await eye.isDisabled())); const before = loads().length; await eye.click(); assert.equal(loads().length, before, 'the switch alone loads nothing'); await page.click('.menu-load-btn'); };
  await page.click('#model-chip');
  assert.equal(await eye.isVisible(), false, 'the Coder has no vision, so there is no toggle');
  await page.click('#model-server-list button[aria-expanded]:not(#model-claude)'); // Bonsai is the first row
  assert.equal(await eye.isVisible(), true, 'vision is asked before loading');
  await page.click('.menu-load-btn');
  await waitFor(async () => (await page.textContent('#model-chip-label')).trim() === 'Bonsai 2.5');
  assert.deepEqual(loads(), ['ternary-bonsai-2.5-27b 32768']);
  await waitFor(async () => (await eye.getAttribute('aria-checked')) === 'true');
  await flip();
  await waitFor(async () => loads().length === 2 && (await eye.getAttribute('aria-checked')) === 'false');
  assert.equal(loads()[1], 'ternary-bonsai-2.5-27b-text 32768');
  await page.click('#model-chip');
  await waitFor(async () => /loaded · vision off/.test(await page.textContent('#model-server-list')));
  assert.equal(await page.locator('.ctx-chip').count(), 0);
  await page.screenshot({ path: path.join(SHOTS, 'server-model-menu-vision.png'), clip: { x: 0, y: 0, width: 1440, height: 900 } });
  await page.keyboard.press('Escape');
  await flip();
  await waitFor(async () => (await eye.getAttribute('aria-checked')) === 'true' && loads().length === 3);
  assert.equal(loads()[2], 'ternary-bonsai-2.5-27b 32768');
});

test('a reply streams in and carries the PC tag', async () => {
  rig.model.script({ content: 'Hello from the server.', chunk: 3 });
  await send('hello');
  await page.waitForSelector('#chat-output .chat-line.assistant .md');
  await waitFor(async () => (await page.textContent('#chat-output .chat-line.assistant:last-of-type')).includes('Hello from the server.'));
  assert.match(await page.textContent('#chat-output .chat-line.user .chat-meta'), /PC/);
  assert.match(await page.textContent('#chat-output .chat-line.assistant .chat-meta'), /PC/);
  assert.match(rig.model.requests.at(-1).body.messages.at(-1).content, /^hello\n\n\[It is (morning|afternoon|evening|night)\. [^:]+\]$/); // this note (the time, or for small talk the part of the day) rides on the newest message only, so the start of the prompt never changes
});

test('a safe tool runs without a dialog and shows as a line in the conversation', async () => {
  rig.model.script({ toolCalls: [{ name: 'get_volume', arguments: {} }] }, { content: 'The volume is fine.' });
  await send('what is the volume');
  await waitFor(async () => (await page.locator('#chat-output .chat-line.steps').allTextContents()).some((t) => /Read volume[\s\S]*on PC/.test(t)));
  assert.equal(await page.locator('#gate-dialog[open]').count(), 0);
});

test('several steps in a row: every step reads as a sentence with where it ran, how long, and what came back; it folds to one line when the turn ends', async () => {
  rig.model.script({ toolCalls: [{ name: 'get_volume', arguments: {} }, { name: 'open_app', arguments: { app: 'notes' } }, { name: 'list_running_apps', arguments: {} }] }, { content: 'Done: the volume is fine and Notes is open.' });
  await send('check the volume, open notes and list what is running');
  const steps = page.locator('#chat-output .chat-line.steps').last();
  await waitFor(async () => (await page.locator('#chat-output .chat-line.assistant').last().textContent()).includes('Notes is open'));
  const text = await steps.textContent();
  assert.match(text, /Read volume/);
  assert.match(text, /Opened notes/);
  assert.match(text, /on PC/);
  assert.match(await steps.locator('.steps-label').textContent(), /^Checked your computer and opened an app or page$/); // the header says it all, the way Claude's own transcript does
  assert.equal(await steps.locator('details.steps-box').evaluate((d) => d.open), false); // folded: the turn is over
  await steps.locator('.steps-head').click();
  assert.equal(await steps.locator('.steps-list > li').count(), 3);
  assert.equal(await steps.locator('.step-flag:not(:empty), .step-meta').count(), 0); // quiet: no badges on a normal step
  assert.deepEqual(await steps.locator('.step-mark [data-icon]').evaluateAll((l) => l.map((x) => x.dataset.icon)), ['sound', 'apps', 'system']);
  assert.ok((await steps.locator('.step-facts').allTextContents()).every((r) => /^on PC/.test(r)), 'where it ran, how long and what came back are inside each step');
  await steps.locator('details.step .step-line').first().click();
  await steps.scrollIntoViewIfNeeded();
  const box = await steps.boundingBox();
  await page.screenshot({ path: path.join(SHOTS, 'server-steps.png'), clip: { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 24), width: 760, height: box.height + 48 } });
});

test('a risky tool opens the approval dialog: target, exact arguments, Deny focused, Esc denies', async () => {
  rig.model.script({ toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] }, { content: 'Okay, I left it open.' });
  await send('close notes');
  await page.waitForSelector('#gate-dialog[open]');
  assert.equal((await page.textContent('#gate-target')).trim(), 'PC');
  assert.match(await page.textContent('#gate-args'), /"app": "notes"/);
  assert.match(await page.textContent('#gate-tier'), /T2/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'gate-deny');
  await page.waitForTimeout(400); // let the entrance finish before the picture
  await page.screenshot({ path: path.join(SHOTS, 'server-approval-dialog.png') });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('gate-dialog').open);
  await waitFor(async () => (await page.locator('#chat-output .chat-line.steps').allTextContents()).some((t) => /Closing notes \(not approved\)/.test(t)));
  assert.equal(rig.pc.calls.filter((c) => c.name === 'close_app' && !c.dryRun).length, 0);
});

test('Approve runs the action, and Enter on the dialog does not approve by itself', async () => {
  rig.model.script({ toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] }, { content: 'Closed.' });
  await send('close notes please');
  await page.waitForSelector('#gate-dialog[open]');
  await page.keyboard.press('Enter'); // focus is on Deny, so Enter denies, never approves
  await page.waitForFunction(() => !document.getElementById('gate-dialog').open);
  assert.equal(rig.pc.calls.filter((c) => c.name === 'close_app' && !c.dryRun).length, 0);

  rig.model.script({ toolCalls: [{ name: 'close_app', arguments: { app: 'notes' } }] }, { content: 'Closed.' });
  await send('close notes now');
  await page.waitForSelector('#gate-dialog[open]');
  await page.click('#gate-approve');
  await waitFor(() => rig.pc.calls.filter((c) => c.name === 'close_app' && !c.dryRun).length === 1);
  await waitFor(async () => (await page.locator('#chat-output .chat-line.assistant').last().textContent()).includes('Closed.'));
});

test('switching to the Mac moves the tag and the next tool runs there', async () => {
  await page.click('#target-switch button[data-target="mac"]');
  await waitFor(() => rig.target.get() === 'mac');
  await waitFor(async () => (await page.getAttribute('#target-switch button[data-target="mac"]', 'aria-pressed')) === 'true');
  assert.equal(await page.getAttribute('#target-switch button[data-target="mac"]', 'aria-pressed'), 'true');
  rig.model.script({ toolCalls: [{ name: 'get_volume', arguments: {} }] }, { content: 'Mac volume read.' });
  await send('volume on the mac');
  await waitFor(async () => (await lastLine('.chat-line.assistant').textContent()).includes('Mac volume read.')); // both model requests are in
  assert.equal(rig.mac.calls.length, 1);
  assert.match(rig.model.requests.at(-2).body.messages[0].content, /ACTIVE TARGET: Mac/);
  assert.match(await page.textContent('#chat-output .chat-line.assistant:last-of-type .chat-meta'), /MAC/);
  await page.click('#target-switch button[data-target="pc"]');
  await waitFor(() => rig.target.get() === 'pc');
});

test('Stop halts the reply where it is and keeps what was written', async () => {
  rig.model.script({ content: `First words. ${'and more '.repeat(200)}THE END`, chunk: 8, delayMs: 40 });
  await send('talk for a long time');
  const reply = page.locator('#chat-output .chat-line.assistant').last();
  await waitFor(async () => (await reply.textContent()).includes('First words.'));
  await page.click('#dock-stop');
  await page.waitForSelector('#dock-stop', { state: 'hidden' });
  const kept = await reply.textContent();
  assert.ok(kept.includes('First words.') && !kept.includes('THE END'));
  assert.match(await page.locator('#chat-output .chat-line.system').last().textContent(), /Stopped/);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await reply.textContent(), kept); // nothing more arrives
});

test('a message with a long attached file is answered, and the line says so while LM Studio loads the model', async () => {
  rig.model.native.loaded.clear(); // ejected in LM Studio
  await waitFor(async () => (await page.getAttribute('#model-chip', 'data-loaded')) === 'no', { timeout: 12_000 });
  rig.model.native.loadDelayMs = 1500;
  // two files, 48,644 characters together: more than the old 48,000, inside what even a 32K context takes (49,152)
  await page.setInputFiles('#attach-input', [1, 2].map((n) => ({ name: `long${n}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`${'a line of a long file\n'.repeat(1105)}FINAL LINE ${n}`) })));
  await waitFor(async () => (await page.locator('.attach-chip').count()) === 2);
  rig.model.script({ content: 'Read the whole file.' });
  await send('summarise this');
  await waitFor(async () => /^Loading .+\.\.\.$/.test((await page.locator('#chat-output .think-label').last().textContent().catch(() => '')) ?? ''));
  await waitFor(async () => (await lastLine('.chat-line.assistant').textContent()).includes('Read the whole file.'), { timeout: 8000 });
  const sent = rig.model.requests.at(-1).body.messages.at(-1).content;
  assert.match(sent, /FINAL LINE 1[\s\S]*FINAL LINE 2/);
  assert.ok(!sent.includes('truncated='), 'neither file was cut');
  await waitFor(async () => (await page.getAttribute('#model-chip', 'data-loaded')) === 'yes', { timeout: 12_000 });
  rig.model.native.loadDelayMs = 0;
});

test('a reply the server no longer has after a reconnect ends with a reason instead of waiting for ever', async () => {
  rig.model.script({ hang: true });
  await send('this one gets lost');
  await waitFor(async () => (await page.locator('#chat-output .think-label').last().textContent()) === 'Waiting for the model...');
  const conv = await page.evaluate(async () => { const l = await import('/src/core/server-link.js'); l.disconnect(); return l.getConvId(); });
  rig.orchestrator.abort(conv); // while the app is away
  await waitFor(() => !rig.orchestrator.isBusy(conv));
  await page.evaluate(async () => (await import('/src/core/server-link.js')).connect());
  await waitFor(async () => /The server stopped before it answered/.test(await lastLine('.chat-line.error').textContent()));
  await page.waitForSelector('#dock-stop', { state: 'hidden' });
});

test('the Server tab shows the connection, the model and both computers', async () => {
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: 'server' } })));
  await page.waitForSelector('#ws-server:not([hidden]) .sys-card');
  const text = await page.textContent('#ws-server');
  assert.match(text, /Connected/);
  assert.match(text, new RegExp(rig.cfg.models.modelId.replace('/', '.')));
  assert.match(text, /PC/);
  assert.match(text, /Mac/);
  await page.screenshot({ path: path.join(SHOTS, 'server-tab.png') });
});

test('settings card is filled from the saved settings', async () => {
  await page.click('[data-page="settings"].nav-item');
  await page.click('#set-nav [data-to="server"]');
  assert.equal(await page.locator('#srv-enabled').count(), 0, 'there is no way to run without the server');
  assert.match(await page.inputValue('#srv-url'), /^ws:\/\/127\.0\.0\.1/);
  assert.equal(await page.inputValue('#srv-token'), api.uiToken);
  assert.equal((await page.textContent('#srv-status')).trim(), 'Connected');
  await page.click('.mode-btn[data-page="chat"]');
});

test('offline: nothing is sent, nothing runs locally, the text comes back, and it reconnects', async () => {
  const port = new URL(api.url).port;
  await api.close();
  await page.waitForFunction(() => document.querySelector('#target-switch')?.dataset.link === 'off', null, { timeout: 8000 });
  const before = rig.model.requests.length;
  await send('anyone there?');
  await waitFor(async () => /not sent.*JARVIS server is offline/s.test(await page.textContent('#link-banner'))); // one line above the card, no box per try (input.test.js)
  assert.equal(await page.inputValue('#hud-chat-input'), 'anyone there?');
  assert.equal(rig.model.requests.length, before);
  await page.screenshot({ path: path.join(SHOTS, 'server-offline.png') });
  api = await startApi(rig, { port: Number(port) });
  await page.waitForFunction(() => document.querySelector('#target-switch')?.dataset.link === 'on', null, { timeout: 30000 });
  assert.equal(await page.textContent('#link-banner'), '');
  await page.fill('#hud-chat-input', ''); // the draft stays with this chat, also over the reload below
});

// Outside the desktop app there is no Tauri bridge, so the original telemetry start-up logs one rejection; that is not ours.
test('the sidebar lists the saved chats from the server, a click reopens one, a reload restores the open chat', async () => {
  await page.waitForSelector('#chat-list .chat-item', { timeout: 15000 });
  assert.ok(await page.locator('#chat-list .chat-item').count() >= 1);
  await page.click('#chat-list .chat-item');
  await page.waitForSelector('#chat-output .chat-line.user');
  await page.reload();
  await page.waitForSelector('#chat-output .chat-line.user', { timeout: 15000 }); // the chat this window was in comes back
});

test('Ctrl+L swaps the input for a maths editor: "2^" opens the exponent at once, and sending gives LaTeX between $ signs', async () => {
  await page.keyboard.press('Control+l');
  await page.waitForSelector('#latex-chip:not([hidden])');
  await page.waitForSelector('#latex-field:not([hidden])');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.click('#latex-field');
  await page.waitForFunction(() => document.querySelector('#latex-field')?.matches(':focus'));
  await page.keyboard.type('2^');
  // the exponent slot exists straight away, before any exponent is typed
  assert.match(await page.$eval('#latex-field', (e) => e.value), /^2\^\{/);
  await page.keyboard.type('3');
  assert.equal(await page.$eval('#latex-field', (e) => e.value), '2^3');
  await waitFor(async () => (await page.$eval('#hud-chat-input', (e) => e.value)) === '$2^3$'); // the editor reports it a moment later
  rig.model.script({ content: 'ok' });
  await page.keyboard.press('Enter');
  await waitFor(() => rig.model.requests.some((r) => r.body.messages.some((m) => typeof m.content === 'string' && m.content.includes('$2^3$'))));
  await waitFor(async () => (await page.$eval('#latex-field', (e) => e.value)) === ''); // the editor empties with the chat's input
  await page.waitForSelector('#chat-output .chat-line.user .chat-text .katex'); // your message is shown typeset, not as $2^3$
  // a chat name with maths in it is typeset in the title and the list, and the list entry keeps the typed text
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:session-name', { detail: { id: document.querySelector('.chat-item.current')?.dataset.id ?? 'x', name: 'Solve $x^2$ now', animate: false } })));
  await page.waitForSelector('#chat-title .katex');
  assert.equal(await page.$eval('#chat-title', (e) => e.dataset.raw), 'Solve $x^2$ now');
  await page.keyboard.press('Control+l');
  assert.equal(await page.isHidden('#latex-chip'), true);
  assert.equal(await page.isHidden('#latex-field'), true);
});

test('a svg fence is drawn as a diagram once it closes; hostile or broken SVG never reaches the page; other code blocks are unchanged', async () => {
  const GOOD = '<svg viewBox="0 0 200 100" width="400" height="200" onload="window.__pwned=1"><title>Flow</title><defs><marker id="a" markerWidth="6" markerHeight="6"><path d="M0 0L6 3L0 6z"/></marker></defs><script>window.__pwned=1</script><foreignObject><div>x</div></foreignObject><a href="https://evil.example/"><rect class="c-teal" x="10" y="10" width="80" height="40" onclick="window.__pwned=1" fill="url(https://evil.example/x.svg#p)"/></a><image href="https://evil.example/i.png" width="10" height="10"/><text class="th" x="20" y="30">Box</text><line class="axis" x1="0" y1="90" x2="200" y2="90" marker-end="url(#a)"/></svg>';
  const out = await page.evaluate(async (good) => {
    const { renderBlocks } = await import('/src/core/markdown.js');
    const host = document.createElement('div');
    const draw = (t) => { host.innerHTML = renderBlocks(t).join(''); return host.innerHTML; };
    const closed = draw('Here:\n\n\u0060\u0060\u0060svg\n' + good + '\n\u0060\u0060\u0060\n\nafter');
    const svg = host.querySelector('.diagram svg');
    const r = {
      drawn: !!svg, width: svg?.getAttribute('width'), height: svg?.getAttribute('height'), viewBox: svg?.getAttribute('viewBox'),
      script: !!host.querySelector('script'), fo: !!host.querySelector('foreignObject'), image: host.querySelector('image')?.getAttribute('href') ?? null,
      onAttrs: [...host.querySelectorAll('*')].some((e) => [...e.attributes].some((a) => /^on/i.test(a.name))),
      outsideHref: [...host.querySelectorAll('*')].some((e) => [...e.attributes].some((a) => /href/i.test(a.name) && !/^\s*#/.test(a.value))),
      outsideUrl: /url\(\s*['"]?https?:/i.test(closed), marker: (/^url\(#([\w-]+)\)$/.exec(svg?.querySelector('line')?.getAttribute('marker-end') ?? '') ?? [])[1], markerId: svg?.querySelector('marker')?.id, teal: !!host.querySelector('rect.c-teal'), label: host.querySelector('figure')?.getAttribute('aria-label'),
      after: /after/.test(closed), noCode: !host.querySelector('.code-box'),
    };
    r.streaming = draw('x\n\n\u0060\u0060\u0060svg\n<svg viewBox="0 0 10 10"><rect');
    r.streamingNoSvg = !host.querySelector('svg') && !!host.querySelector('.diagram-pending');
    r.streamingTwoTicks = (draw('\u0060\u0060\u0060svg\n<svg viewBox="0 0 10 10"></svg>\n\u0060\u0060'), !!host.querySelector('.diagram-pending'));
    draw('\u0060\u0060\u0060svg\n<svg viewBox="0 0 10 10"><rect></svg>\n\u0060\u0060\u0060\n\nnext paragraph');
    r.broken = { code: !!host.querySelector('.code-box'), note: /diagram failed to render/.test(host.innerHTML), svg: !!host.querySelector('svg'), next: /next paragraph/.test(host.textContent) };
    draw('\u0060\u0060\u0060svg\n<svg width="10" height="10"><rect/></svg>\n\u0060\u0060\u0060');
    r.noViewBoxFromSize = host.querySelector('.diagram svg')?.getAttribute('viewBox');
    draw('\u0060\u0060\u0060svg\n<svg><rect/></svg>\n\u0060\u0060\u0060');
    r.noBox = { note: /failed to render/.test(host.innerHTML), code: !!host.querySelector('.code-box') };
    draw('\u0060\u0060\u0060python\nprint(1)\n\u0060\u0060\u0060');
    r.python = { code: !!host.querySelector('.code-box'), diagram: !!host.querySelector('.diagram, .diagram-pending, .diagram-note') };
    return r;
  }, GOOD);
  assert.equal(out.drawn, true, 'the closed svg fence is drawn inline');
  assert.deepEqual([out.width, out.height, out.viewBox], ['100%', null, '0 0 200 100'], 'full width, no fixed height, the viewBox kept');
  assert.equal(out.noCode, true, 'a drawn diagram is not shown as code');
  assert.deepEqual([out.script, out.fo, out.onAttrs, out.outsideHref, out.outsideUrl, out.image], [false, false, false, false, false, null], 'nothing that runs or reaches outside survives');
  assert.ok(out.marker && out.marker === out.markerId, 'a reference inside the document stays, under the new name of what it points at');
  assert.equal(out.teal, true);
  assert.equal(out.label, 'Flow');
  assert.equal(out.after, true);
  assert.equal(out.streamingNoSvg, true, 'half a diagram is only a placeholder');
  assert.equal(out.streamingTwoTicks, true, 'a closing fence that has not fully arrived is still a placeholder');
  assert.deepEqual(out.broken, { code: true, note: true, svg: false, next: true }, 'a broken SVG falls back to code with a note and the rest of the message is intact');
  assert.equal(out.noViewBoxFromSize, '0 0 10 10');
  assert.deepEqual(out.noBox, { note: true, code: true });
  assert.deepEqual(out.python, { code: true, diagram: false });
  // and in a real reply
  rig.model.script({ content: 'The flow:\n\n\u0060\u0060\u0060svg\n<svg viewBox="0 0 120 60"><rect class="c-amber" x="5" y="5" width="50" height="30"/><text class="t" x="10" y="25">A</text></svg>\n\u0060\u0060\u0060\n\nDone.' });
  await send('draw a diagram');
  await page.waitForSelector('#chat-output .chat-line.assistant .diagram svg');
  assert.equal(await page.locator('#chat-output .chat-line.assistant .diagram-pending').count(), 0);
  const box = await page.$eval('#chat-output .chat-line.assistant .diagram svg', (e) => { const r = e.getBoundingClientRect(); return { w: Math.round(r.width), parent: Math.round(e.parentElement.getBoundingClientRect().width) }; });
  assert.ok(box.w > 100 && box.w <= box.parent, 'it scales to the bubble');
});

test('each attached file gets a preview card, in the composer and above the sent message', async () => {
  const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 60>>stream
BT /F1 24 Tf 20 150 Td (Quarterly report) Tj ET
0 0 200 40 re f
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`;
  await page.setInputFiles('#attach-input', [
    { name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) },
    { name: 'notes-with-a-rather-long-name.txt', mimeType: 'text/plain', buffer: Buffer.from('shopping list\n- apples\n- pears\n- a much longer line that has to wrap inside the card\n') },
  ]);
  await waitFor(async () => (await page.locator('#attach-row .file-card').count()) === 2);
  assert.equal(await page.locator('#attach-row .file-card img[alt="report.pdf"]').count(), 1, 'a PDF shows its first page');
  assert.match(await page.locator('#attach-row .file-peek').textContent(), /shopping list/);
  rig.model.script({ content: 'Two files, thanks.' });
  await send('summarise these');
  await waitFor(async () => (await lastLine('.chat-line.assistant').textContent()).includes('Two files, thanks.'));
  assert.equal(await lastLine('.chat-line.user').locator('.file-card').count(), 2);
  assert.equal(await page.locator('#attach-row .file-card').count(), 0);
});

test('an attached image is uploaded and reaches the model; with vision off the message and the picture stay in the composer and it says why', async () => {
  const native = rig.model.native;
  for (const key of native.installed) native.vision.add(key); // whichever model the tests above left chosen can see
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const png = { name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
  await page.setInputFiles('#attach-input', png);
  await page.waitForSelector('#attach-row .attach-chip');
  rig.model.script({ content: 'A single dot.' });
  await send('what is in this picture?');
  await waitFor(async () => (await lastLine('.chat-line.assistant').textContent()).includes('A single dot.'));
  assert.equal(rig.model.requests.at(-1).body.messages.at(-1).content[1].image_url.url, `data:image/png;base64,${data}`);
  assert.equal(await lastLine('.chat-line.user').locator('.file-card img[alt="dot.png"]').count(), 1);
  assert.equal(await page.locator('#attach-row .attach-chip').count(), 0);

  native.vision.clear();
  const before = rig.model.requests.length;
  await page.setInputFiles('#attach-input', png);
  await send('and this one?');
  await waitFor(async () => /Not sent: the model cannot see images now/.test(await lastLine('.chat-line.system').textContent()));
  assert.equal(await page.inputValue('#hud-chat-input'), 'and this one?');
  assert.equal(await page.locator('#attach-row .attach-chip').count(), 1);
  assert.equal(rig.model.requests.length, before);
  await page.click('#attach-row .attach-chip'); // leave the composer as it was
  await page.fill('#hud-chat-input', '');
});

test('no script errors on the page', () => { assert.deepEqual(errors.filter((e) => !/transformCallback/.test(e)), []); });

test('classic design with the server: Browser opens in the panel, comes back after Intel, and survives a restart', async () => {
  await page.goto(`http://localhost:${VITE_PORT}`);
  await page.evaluate(() => localStorage.setItem('jarvis.ui', 'classic'));
  await page.goto(`http://localhost:${VITE_PORT}/classic.html`);
  await page.waitForSelector('#target-switch:not([hidden])', { timeout: 15000 });
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:open-tab', { detail: { id: 'browser' } })));
  const inPanel = () => page.waitForSelector('#workspace .bw-box', { state: 'attached' });
  await inPanel();
  assert.equal(await page.isVisible('#page-intel'), false);
  await page.click('.mode-btn[data-page="intel"]');
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('jarvis:intel-open', { detail: { tab: 'playwright' } })));
  await page.waitForSelector('#intel-pw .bw-box', { state: 'attached' });
  await page.click('.mode-btn[data-page="chat"]');
  await inPanel();
  await page.reload();
  await inPanel();
});
