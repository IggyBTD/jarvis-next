// What was missing besides programs on the screen: files of a mail and of OneDrive, making and changing files, files between the two computers,
// cancelling and repeating reminders, the past in the calendar, long Notion pages, apps by their own name.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmDir, testConfig, tmpDir } from '../helpers.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { replaceIn } from '../../agent/registry/files-more.js';
import { docx, pdf, xlsx } from '../../shared/doc-write.js';
import { textFromBytes } from '../../shared/doc-text.js';
import { xlsxSheets } from '../../shared/file-extract.js';
import { registerGoogleTools } from '../../server/core/google-tools.js';
import { registerMicrosoftTools } from '../../server/core/microsoft-tools.js';
import { registerNotionTools } from '../../server/core/notion-tools.js';
import { chooser, registerAttachmentTools } from '../../server/core/attachment-tools.js';
import { registerTransfer } from '../../server/core/file-transfer.js';
import { span } from '../../server/core/calendar-span.js';
import { createReminders, localToMs, nextTime, registerTimeTools } from '../../server/core/reminders.js';
import { selectTools } from '../../server/core/tool-select.js';
import { makeRig } from '../rig.js';

const root = fs.realpathSync(tmpDir('gaps')), down = path.join(root, 'Downloads'); fs.mkdirSync(down);
const c = testConfig((f) => { f['files.json'].roots = { win32: [root, down], darwin: [root, down] }; });
test.after(() => { c.cleanup(); rmDir(root); });
const calls = [], registry = (os = 'win32') => createRegistry({ cfg: c.cfg, machineId: 'pc', os, runProgram: async (s) => { calls.push(s); return { code: 0, stdout: 'started Rekordbox 7', stderr: '' }; } });
const run = async (name, args) => { const r = await registry().execute(name, { args }); return r.ok ? r.data : { error: r.error }; };
const tools = () => { const t = new Map(); return { t, router: { register: (d) => t.set(d.name, d) } }; };
const TEXT = '# Plan\n\nDemand is **elastic**, ma\u00f1ana.\n\n- one\n- two\n\n| Item | Amount |\n|---|---|\n| Bread | 1,234.50 |\n| Total | =SUM(B2:B2) |\n';

test('documents: what is written can be read back; what a format cannot hold is said', async () => {
  const w = (await textFromBytes('a.docx', docx(TEXT))).text; assert.match(w, /^Plan\nDemand is elastic, ma\u00f1ana\./); assert.match(w, /Bread\t1,234\.50/); const p = await textFromBytes('a.pdf', pdf(`${TEXT}\n\n${'More words. '.repeat(900)}`)); assert.ok(p.pages > 1); assert.match(p.text, /ma\u00f1ana/);
  assert.deepEqual(await xlsxSheets(xlsx(TEXT)), [{ name: 'Plan', rows: [['Item', 'Amount'], ['Bread', '1234.5'], ['Total', '']] }]); assert.deepEqual((await xlsxSheets(xlsx('a,b\n1,2026-12-24\n12%,007')))[0].rows, [['a', 'b'], ['1', '2026-12-24'], ['0.12', '007']]);
  assert.throws(() => pdf('\u03c0'), /cannot show \u03c0/); assert.throws(() => xlsx('a,b\n1,"=WEBSERVICE(""http://x"")"'), /outside the sheet/); assert.throws(() => xlsx('a,b\n1,=[other.xlsx]S!A1'), /outside the sheet/); assert.throws(() => xlsx('hello'), /table/);
});

test('make_document and edit_file: nothing is overwritten unasked, one place is changed exactly, line endings stay', async () => {
  const made = await run('make_document', { path: path.join(root, 'essay.docx'), content: TEXT }); assert.ok(fs.statSync(made.made).size > 1000); assert.match((await run('make_document', { path: path.join(root, 'essay.docx'), content: 'x' })).error, /already exists/); assert.match((await run('make_document', { path: path.join(root, 'x.exe'), content: 'x' })).error, /\.docx, \.xlsx or \.pdf/); assert.ok((await run('make_document', { path: '/etc/x.pdf', content: 'x' })).error);
  const f = path.join(root, 'n.md'); fs.writeFileSync(f, 'one\r\ntwo\r\ntwo\r\nthree\r\n'); assert.deepEqual(await run('edit_file', { path: f, find: 'one\ntwo', replace: 'ONE\ntwo' }).then((r) => [r.times, r.at_line]), [1, 1]); assert.equal(fs.readFileSync(f, 'utf8'), 'ONE\r\ntwo\r\ntwo\r\nthree\r\n');
  assert.match((await run('edit_file', { path: f, find: 'two', replace: '2' })).error, /2 times/); await run('edit_file', { path: f, find: 'two', replace: '$&', all: true }); assert.match(fs.readFileSync(f, 'utf8'), /ONE\r\n\$&\r\n\$&/); assert.throws(() => replaceIn('Hello  World\n', 'hello world', 'x'), /Line 1 is: "Hello  World"/);
  fs.writeFileSync(path.join(root, 'old.txt'), Buffer.from([0x61, 0xe9])); assert.match((await run('edit_file', { path: path.join(root, 'old.txt'), find: 'a', replace: 'b' })).error, /UTF-8/); fs.writeFileSync(path.join(root, 'run.ps1'), 'a'); assert.ok((await run('edit_file', { path: path.join(root, 'run.ps1'), find: 'a', replace: 'b' })).error);
});

test('a file goes to the other computer in pieces and arrives whole; programs do not', async () => {
  const bytes = Buffer.from(Array.from({ length: 1_100_000 }, (_, i) => i % 251)); fs.writeFileSync(path.join(root, 'song.mp3'), bytes); const io = { files: { out: (_m, b) => registry().execute('file_out', { args: b }), in: (_m, b) => registry().execute('file_in', { args: b }) } };
  const { t, router } = tools(); registerTransfer(router, { machines: { pc: { label: 'PC' }, mac: { label: 'Mac' } } }); const go = () => t.get('transfer_file').handler({ path: path.join(root, 'song.mp3') }, { caps: io, target: 'pc' });
  const r = await go(); assert.equal(r.on, 'Mac'); assert.ok(fs.readFileSync(r.saved).equals(bytes)); assert.match((await go()).saved, /song \(2\)\.mp3$/);
  for (const name of ['x.exe', 'x.ps1', 'x.lnk', 'x', '../../x.bat', '.bashrc']) assert.match((await run('file_in', { name, id: 'abcd', offset: 0, data: '', done: true })).error, /does not take in/, name); assert.equal(path.dirname((await run('file_in', { name: '..\\..\\a.pdf', id: 'abcd', offset: 0, data: 'QQ==', done: true })).saved), path.join(down, 'From JARVIS'));
});

test('attachments: Gmail and Outlook, by name, read in parts or kept', async () => {
  const file = pdf('Worksheet 7: waves'), { t, router } = tools(), one = (id) => ({ connected: () => [{ id, name: id, email: `${id}@x.es`, tokenFile: id }] });
  const google = registerGoogleTools(router, { accounts: one('g'), clientFile: '', create: () => ({ endpoints: { gmail: 'gm' }, async api(_b, p) { return p.includes('/attachments/') ? { data: file.toString('base64url') } : { payload: { parts: [{ filename: '', body: {} }, { filename: 'Worksheet.pdf', mimeType: 'application/pdf', body: { attachmentId: 'A1', size: file.length } }, { filename: 'note.txt', mimeType: 'text/plain', body: { data: Buffer.from('small').toString('base64url') } }] } }; } }) });
  const microsoft = registerMicrosoftTools(router, { accounts: one('m'), clientFile: '', create: () => ({ async api(p, _h, o) { if (o?.as === 'bytes') return p.includes('/drive/') ? docx('From the drive') : file; if (p.includes('/drive/items/')) return { name: 'Plan.docx', size: 900 }; return { value: [{ '@odata.type': '#microsoft.graph.fileAttachment', id: 'x', name: 'Worksheet.pdf', size: 900, contentType: 'application/pdf' }] }; } }) });
  registerAttachmentTools(router, { services: { google: { accounts: one('g'), ...google }, microsoft: { accounts: one('m'), ...microsoft } } }); const at = t.get('mail_attachment'), kept = [], ctx = { target: 'pc', caps: { files: { in: async (_m, b) => { kept.push(b); return { ok: true, data: { saved: 'p' } }; } } } };
  assert.match((await at.handler({ service: 'google', id: 'i', name: 'worksheet' }, ctx)).text, /Worksheet 7: waves/); assert.equal((await at.handler({ service: 'google', id: 'i', name: 'note.txt' }, ctx)).text, 'small'); await assert.rejects(at.handler({ service: 'google', id: 'i' }, ctx), /Worksheet\.pdf, note\.txt/); await assert.rejects(at.handler({ service: 'google', id: 'i', name: 'zzz' }, ctx), /no attachment "zzz"/);
  assert.match((await at.handler({ service: 'microsoft', id: 'i' }, ctx)).text, /waves/); assert.equal((await at.handler({ service: 'microsoft', id: 'i', save: true }, ctx)).saved, 'p'); assert.ok(Buffer.from(kept[0].data, 'base64').equals(file)); assert.deepEqual([at.tierOf({}), at.tierOf({ save: true })], ['T1', 'T2']);
  assert.match((await t.get('microsoft_onedrive_read').handler({ id: 'z' })).text, /From the drive/); assert.throws(() => chooser()([]), /no attachments/);
});

test('calendar: a day in the past, whole days, also over the change to summer time', () => {
  const { from, to } = span('2026-03-28', 2, 0); assert.deepEqual([from.getDate(), from.getHours(), to.getDate(), to.getHours()], [28, 0, 30, 0]); assert.equal(span(undefined, 7, 1000).from.getTime(), 1000); assert.throws(() => span('2026-02-30', 1, 0), /not a day/);
});

test('reminders: repeat at the same time on the clock, are cancelled by words, and a week away brings one back', () => {
  const Z = 'Europe/Madrid', ms = (s) => localToMs(s, Z), next = (at, every, now = at) => new Intl.DateTimeFormat('sv-SE', { timeZone: Z, dateStyle: 'short', timeStyle: 'short' }).format(nextTime({ at: ms(at), every }, typeof now === 'string' ? ms(now) : now, Z));
  assert.equal(next('2026-03-28 08:00', 'day'), '2026-03-29 08:00'); assert.equal(next('2026-10-24 08:00', 'day'), '2026-10-25 08:00'); assert.equal(next('2027-01-01 08:00', 'weekday'), '2027-01-04 08:00'); assert.equal(next('2026-01-31 08:00', 'month'), '2026-02-28 08:00'); assert.equal(next('2026-12-01 08:00', 'week', '2026-12-20 09:00'), '2026-12-22 08:00');
  let now = ms('2026-12-01 07:00'), clients = 0; const dir = tmpDir('rem'), fired = [], rem = createReminders({ dataDir: dir, bus: { publish: (_t, e) => fired.push(e.text) }, clientCount: () => clients, timezone: Z, now: () => now }), { t, router } = tools(); registerTimeTools(router, { reminders: rem, timezone: Z, now: () => now });
  t.get('set_reminder').handler({ when: '2026-12-01 08:00', text: 'take the bin out', every: 'day' }); t.get('set_timer').handler({ minutes: 30, label: 'pasta' }); for (let d = 0; d < 7; d++) { now += 86_400_000; rem.tick(); } assert.equal(rem.missedFor().length, 2); clients = 1; rem.deliverMissed(); assert.deepEqual(fired.sort(), ['pasta', 'take the bin out']);
  assert.equal(rem.list()[0].every, 'day'); assert.match(t.get('cancel_reminder').handler({ text: 'dog' }).error, /take the bin out/); assert.equal(t.get('cancel_reminder').handler({ text: 'BIN' }).cancelled.text, 'take the bin out'); assert.match(t.get('cancel_reminder').handler({}).error, /no timer/); rmDir(dir);
});

test('Notion: a long page in parts, and the next rows of a database', async () => {
  const { t, router } = tools(), asked = []; registerNotionTools(router, { accounts: { connected: () => [{ name: 'n', tokenFile: 'x' }] }, create: () => ({ async api(p, body) { if (p.endsWith('/query')) { asked.push(body.start_cursor); return { results: [], has_more: true, next_cursor: 'c2' }; } if (p.startsWith('/pages/db')) throw Object.assign(new Error('x'), { status: 404 }); return p.includes('markdown') ? { markdown: 'word '.repeat(2400) } : { properties: {} }; } }) }); const read = t.get('notion_read').handler;
  const a = await read({ id: 'p1', part: 2 }); assert.deepEqual([a.part, a.of], [2, 3]); assert.equal((await read({ id: 'db1' })).after, 'c2'); await read({ id: 'db1', after: 'c2' }); assert.deepEqual(asked, [undefined, 'c2']);
});

test('apps by their own name: from the Start menu only, never a line of commands; a program is not opened as a file', async () => {
  assert.equal((await run('open_app', { app: 'rekordbox' })).started, 'Rekordbox 7'); assert.equal(calls.at(-1).env.JARVIS_A_name, 'rekordbox'); assert.ok(!calls.at(-1).args.join(' ').includes('rekordbox')); for (const app of ['calc | del', '..\\x.exe', '"x"', 'a;b']) assert.match((await run('open_app', { app })).error, /not the name of an app/, app);
  fs.writeFileSync(path.join(root, 'setup.exe'), 'x'); assert.match((await run('open_file', { path: path.join(root, 'setup.exe') })).error, /could start a program/);
});

test('the list every chat starts with is as before; the rest of a group comes with its words', async () => {
  const r = await makeRig(); try {
    const names = (text) => r.router.toolDefs('pc', { text, kept: {}, turn: 1 }).names, first = names('hello'); for (const n of ['open_app', 'set_volume', 'lock_screen', 'write_file', 'get_clipboard', 'run_user_script']) assert.ok(first.includes(n), n); assert.ok(!first.includes('media_next')); assert.ok(first.length <= 19);
    const on = r.cfg.actions.actions.filter((a) => a.enabled && !a.system), base = ['apps', 'audio', 'time', 'memory', 'power', 'workspaces', 'files', 'clipboard', 'scripts']; assert.equal(on.filter((a) => base.includes(a.category)).length, r.cfg.actions.maxToolsPerRequest, 'the first list is exactly full');
    for (const [text, n] of [['next song', 'media_next'], ['put the sound on my headphones, change the audio output', 'set_audio_output'], ['change a line in notes.md', 'edit_file'], ['make a pdf file of it', 'make_document'], ['put the computer to sleep', 'sleep'], ['is the wifi ok?', 'wifi_status'], ['close spotify', 'close_app']]) assert.ok(names(text).includes(n), `${text}: ${n}`);
    for (const n of ['shutdown', 'restart', 'kill_process', 'install_updates', 'toggle_wifi', 'empty_recycle_bin', 'force_quit_app', 'clean_downloads']) assert.equal(r.cfg.actions.actions.find((a) => a.name === n).enabled, false, n);
    assert.match(r.router.toolDefs('pc', { text: 'hi', kept: {}, turn: 1 }).tools.find((x) => x.function.name === 'open_app').function.description, /spotify.*Any other app/s);
    assert.ok(selectTools({ defs: r.cfg.actions.actions, text: 'cancel the timer', max: 16 }).tools.some((x) => x.name === 'cancel_reminder'));
  } finally { await r.close(); }
});
