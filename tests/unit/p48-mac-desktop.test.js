// Computer use on the Mac: the rules under the Mac's names, the switch (off: nothing listed, refused, nothing started; on: a pretend helper), the
// build with a pretend runProgram, and that the Swift helper speaks what manager.js sends. Nothing here runs on a Mac.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { judge, keyOk, macKeyOk, never } from '../../agent/desktop/rules.js';
import { createDesktop } from '../../agent/desktop/manager.js';
import { build, MAC_SOURCE, sources } from '../../agent/sidecars/desktop-helper.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { registerComputerTools } from '../../server/core/computer-tools.js';
import { buildMacBundle } from '../../scripts/make-mac-bundle.js';
import { loadConfig, ROOT } from '../../server/core/config.js';
import { MAC_OFF } from '../../shared/computer-switch.js';
import { makeRig } from '../rig.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'p48-'));
const mac = (app, bundle = 'x.y', title = 'x') => never({ app, bundle, title });

test('rules: what is never used on a Mac, by file name and by bundle id; Windows stays as it was', () => {
  for (const app of ['Terminal', 'iTerm', 'iTerm2', 'Ghostty', 'Warp', 'Keychain Access', 'Passwords', 'System Settings', 'Script Editor', 'Shortcuts', 'Automator', 'Activity Monitor', 'Installer', 'Xcode', 'Safari', 'Safari Technology Preview', 'Google Chrome', 'Firefox', 'Microsoft Edge', 'Brave Browser', 'Arc', 'Screen Sharing', 'iPhone Mirroring', 'Spotlight', 'Raycast', 'Disk Utility', 'App Store', 'Visual Studio Code', 'Python', 'JARVIS', '1Password 7 - Password Manager', '']) assert.ok(mac(app), app);
  for (const id of ['com.apple.Terminal', 'com.googlecode.iterm2', 'com.apple.systempreferences', 'com.apple.Passwords', 'com.apple.keychainaccess', 'com.apple.Safari', 'com.apple.Safari.WebApp.1234', 'com.google.Chrome.app.abc', 'com.apple.ScriptEditor2', 'com.apple.dt.Xcode', 'com.jarvis.launcher']) assert.ok(mac('Renamed', id), id);
  for (const app of ['Spotify', 'Finder', 'Notes', 'Messages', 'Mail', 'Discord', 'Preview', 'Pages', 'Calculator']) assert.equal(mac(app, 'com.apple.finder'), null, app);
  assert.equal(never({ app: 'Shortcuts', title: 'x' }), null, 'without a bundle the Mac lists are not used');
});

test('rules: the Mac keys, chat programs, Finder', () => {
  for (const k of ['Enter', 'Cmd+S', 'cmd + shift + n', 'Cmd+A', 'Alt+Left', 'Cmd+Delete', 'F5', 'Esc']) assert.ok(macKeyOk(k), k);
  for (const k of ['Cmd+Space', 'Alt+Cmd+Space', 'Cmd+Tab', 'Shift+Cmd+Tab', 'Cmd+Q', 'Shift+Cmd+Q', 'Ctrl+Cmd+Q', 'Cmd+Ctrl+Q', 'Alt+Cmd+Esc', 'Cmd+Option+Escape', 'Ctrl+Space', 'Ctrl+Up', 'Ctrl+Left', 'Ctrl+F3', 'Cmd+Shift+4', 'Win+R']) assert.ok(!macKeyOk(k), k);
  assert.ok(!keyOk('Cmd+S'), 'Windows presses no Cmd');
  const j = (app, o) => judge({ app, mac: true, ...o });
  assert.ok(j('Messages', { kind: 'key', text: 'Enter' }).ask); assert.ok(j('Mail', { kind: 'key', text: 'Enter' }).ask); assert.ok(j('Mail', { kind: 'key', text: 'Cmd+Shift+D' }).ask); assert.ok(j('Messages', { kind: 'type', text: 'a\nb' }).ask); assert.ok(j('Mail', { kind: 'key', text: 'Delete', item: { role: 'ListItem', name: 'x' } }).ask);
  assert.ok(j('Finder', { kind: 'key', text: 'Enter' }).ask); assert.ok(j('Finder', { kind: 'key', text: 'Cmd+Delete' }).ask); assert.ok(j('Finder', { kind: 'key', text: 'Cmd+O' }).ask); assert.ok(j('Finder', { kind: 'key', text: 'Cmd+Down' }).ask); assert.ok(j('Finder', { kind: 'type', text: 'x' }).ask); assert.ok(j('Finder', { kind: 'double', item: { role: 'ListItem', name: 'x.command' } }).ask); assert.ok(j('Finder', { kind: 'click', item: { role: 'MenuItem', name: 'Open With' } }).ask);
  assert.ok(j('Finder', { kind: 'click', item: { role: 'MenuItem', name: 'Move to Trash' } }).ask); assert.ok(j('Spotify', { kind: 'click', item: { role: 'MenuItem', name: 'Quit Spotify' } }).ask);
  assert.equal(j('Notes', { kind: 'type', text: 'x' }), null); assert.equal(j('Notes', { kind: 'key', text: 'Cmd+S' }), null); assert.ok(j('Notes', { kind: 'key', text: 'Cmd+Q' }).no);
  assert.equal(judge({ app: 'Mail', kind: 'key', text: 'Enter' }), null, 'the Windows rules are what they were');
});

const pretend = (did = []) => ({ did, events: new EventEmitter(), running: () => false, stop() {}, async ask(b) {
  did.push(b);
  const w = { window: 7, app: 'Finder', bundle: 'com.apple.finder', title: 'Downloads' };
  if (b.do === 'windows') return [w, { window: 8, app: 'Terminal', bundle: 'com.apple.Terminal', title: 'zsh' }];
  if (b.do === 'ask') return { shown: true };
  return b.do === 'act' ? true : { ...w, items: [{ ref: 1, role: 'ListItem', name: 'a.command' }], cut: false };
} });
const registry = (on, extra = {}) => {
  const cfg = loadConfig(); cfg.dataDir = tmp(); delete cfg.policy.computerUse; cfg.machines.machines.mac.workspaceDir = tmp();
  if (on !== undefined) cfg.policy.computerUse = { mac: on };
  return createRegistry({ cfg, machineId: 'mac', os: 'darwin', ...extra });
};

test('switched off (as shipped, and when the setting is missing): nothing listed, refused, nothing built or started', async () => {
  assert.equal(loadConfig().policy.computerUse.mac, false);
  for (const on of [undefined, false]) {
    const started = [], helper = pretend(), r = registry(on, { desktopHelper: helper, runProgram: async (s) => { started.push(s); return { code: 0, stdout: '', stderr: '' }; } });
    assert.ok(!r.list().some((a) => a.name === 'desktop' || a.category === 'computer'));
    for (const b of [{ do: 'windows' }, { do: 'end' }]) { const out = await r.execute('desktop', { args: b }); assert.equal(out.ok, false); assert.equal(out.error, MAC_OFF); }
    r.stopBackground(); assert.equal(helper.did.length, 0); assert.equal(started.length, 0);
  }
  const rig = await makeRig();
  try {
    registerComputerTools(rig.router);
    const names = (t) => rig.router.toolDefs(t, { text: 'click play in the spotify app on my screen', kept: {}, turn: 1 }).names.filter((n) => n.startsWith('computer_'));
    assert.deepEqual(names('pc'), ['computer_look', 'computer_act']); assert.deepEqual(names('mac'), []);
    assert.ok(!rig.router.has('computer_look', 'mac') && !rig.router.has('computer_act', 'mac'));
    rig.cfg.policy.computerUse = { mac: true }; assert.deepEqual(names('mac'), ['computer_look', 'computer_act']);
  } finally { await rig.close(); }
});

test('switched on: the pretend helper is used, with the Mac rules', async () => {
  const helper = pretend(), r = registry(true, { desktopHelper: helper });
  assert.ok(r.list().some((a) => a.name === 'desktop'));
  const run = async (args) => r.execute('desktop', { args });
  const all = await run({ do: 'windows' }); assert.match(all.data.windows[1].off, /terminal/);
  const d = createDesktop({ helper }), chat = 'c';
  await d.run({ do: 'confirm', chat, id: (await d.run({ do: 'look', chat, app: 'finder' })).needs.id });
  assert.ok((await d.run({ do: 'act', chat, kind: 'key', text: 'Enter' })).needs, 'Enter in Finder asks');
  assert.ok((await d.run({ do: 'act', chat, kind: 'key', text: 'Cmd+O' })).needs);
  await assert.rejects(d.run({ do: 'act', chat, kind: 'key', text: 'Cmd+Space' }), /not one JARVIS presses/);
});

test('build: swiftc through runProgram, named by the source, signed under a fixed name; without the tools a plain sentence', async () => {
  const dataDir = tmp(), ran = [];
  const good = async (s) => { ran.push(s); if (s.file === 'swiftc') fs.writeFileSync(s.args[s.args.indexOf('-o') + 1], 'bin'); return { code: 0, stdout: '', stderr: '' }; };
  const out = await build({ dataDir, runProgram: good, os: 'darwin' });
  assert.match(path.basename(out), /^jarvis-desktop-[0-9a-f]{16}\.bin$/); assert.ok(fs.existsSync(out));
  assert.deepEqual(ran.map((s) => s.file), ['xcode-select', 'swiftc', 'codesign']);
  assert.ok(ran[1].args.includes('-O') && ran[1].args.at(-1) === MAC_SOURCE);
  assert.deepEqual(ran[2].args.slice(0, 5), ['--force', '--sign', '-', '--identifier', 'com.jarvis.desktop-helper']);
  assert.equal(await build({ dataDir, runProgram: good, os: 'darwin' }), out); assert.equal(ran.length, 3, 'built once');
  for (const bad of [async () => ({ code: 2, stdout: '', stderr: 'no developer tools' }), async () => { throw new Error('cannot start xcode-select: ENOENT'); }]) await assert.rejects(build({ dataDir: tmp(), runProgram: bad, os: 'darwin' }), /install the Command Line Tools: xcode-select --install/);
  const fails = tmp();
  await assert.rejects(build({ dataDir: fails, os: 'darwin', runProgram: async (s) => ({ code: s.file === 'swiftc' ? 1 : 0, stdout: '', stderr: 'x.swift:1: error: nope' }) }), /could not be built: .*nope/);
  assert.deepEqual(fs.readdirSync(path.join(fails, 'desktop')), []);
  assert.ok(!sources().some((f) => f.endsWith('.swift')), 'Windows does not get the Swift file');
});

test('the Swift helper speaks the words manager.js sends, and the Mac bundle carries it', async () => {
  const swift = fs.readFileSync(MAC_SOURCE, 'utf8'), manager = fs.readFileSync(path.join(ROOT, 'agent/desktop/manager.js'), 'utf8');
  const sent = new Set([...manager.matchAll(/helper\.ask\(\{ do: '(\w+)'/g)].map((m) => m[1])); assert.ok(sent.size >= 7, [...sent].join());
  for (const word of sent) assert.ok(swift.includes(`what == "${word}"`), word);
  for (const kind of ['click', 'double', 'right', 'type', 'key', 'scroll']) assert.match(swift, new RegExp(`(case|kind ==)[^\\n]*"${kind}"`), kind);
  for (const key of ['window', 'turn', 'kind', 'text', 'add', 'ref', 'x', 'y', 'app', 'say', 'picture', 'still', 'card']) assert.ok(swift.includes(`"${key}"`), key);
  for (const event of ['ready', 'stopped', 'answer']) assert.ok(swift.includes(`"event": "${event}"`), event);
  for (const never_ of ['AXIsProcessTrustedWithOptions', 'CGRequestScreenCaptureAccess']) assert.ok(!swift.includes(never_), `${never_} would open a system prompt`);
  const b = await buildMacBundle({ outDir: tmp() });
  for (const f of ['agent/desktop/mac/JarvisDesktop.swift', 'agent/desktop/manager.js', 'shared/computer-switch.js']) assert.ok(b.files.includes(f), f);
});
