// The folder under the message box: the project folder the person picked, the folders added to it, the chooser's listing and the
// repository's page on GitHub. Kept in data/project.json ({ folder, recent, extras: { <project folder>: [..] } }). The server reads the disk
// itself (it starts no program). Only the person's own requests come here (server/api/http.js); none of it is a tool of the model.
// The chooser shows folder names only, never JARVIS's own data folder or the folders of the system and its credentials.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { systemFolders, within } from '../../shared/command-scope.js';
import { readJson, writeJsonAtomic } from '../../shared/util.js';

const MAX_LIST = 1000, MAX_EXTRA = 8, MAX_RECENT = 6;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const folderList = (v) => (Array.isArray(v) ? v.filter((f) => typeof f === 'string' && isDir(f)) : []);

// The web page of a repository's GitHub remote (origin first), from the text of .git/config. Only github.com over https or ssh. The address
// is built from the owner and the name alone, so a user name or token written into the remote never gets into it.
export function githubPage(config) {
  const urls = new Map();
  let remote = null;
  for (const line of String(config).split('\n')) {
    const s = line.trim();
    if (s.startsWith('[')) { remote = /^\[remote\s+"(.+)"\]/i.exec(s)?.[1] ?? null; continue; }
    const m = remote !== null && /^url\s*=\s*"?([^"#;]+)/i.exec(s);
    if (m && !urls.has(remote)) urls.set(remote, m[1].trim());
  }
  if (!urls.size) return { why: 'This repository has no remote.' };
  const page = (u) => {
    const m = /^(?:https:\/\/(?:[^/]*@)?github\.com(?::443)?\/|ssh:\/\/(?:[^/@]*@)?github\.com(?::22)?\/|[\w.-]+@github\.com:\/?)([A-Za-z0-9-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(u ?? '');
    return m && !/^\.+$/.test(m[2]) ? `https://github.com/${m[1]}/${m[2]}` : null;
  };
  const url = [urls.get('origin'), ...urls.values()].map(page).find(Boolean);
  return url ? { url } : { why: 'The remote is not on github.com.' };
}

export function createProjectFolder({ dataDir, protect = systemFolders(process.platform, os.homedir()) }) {
  const file = path.join(dataDir, 'project.json');
  const saved = () => readJson(file) ?? {};
  const save = (j) => writeJsonAtomic(file, j);
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const locked = (p) => [real(dataDir), ...protect].some((root) => within(p, root, process.platform, { loose: true }));

  // A typed or clicked path -> the folder's path, or what is wrong with it in words.
  function check(raw) {
    const s = String(raw ?? '').trim().replace(/^"(.*)"$/, '$1'); // Explorer's "Copy as path" puts quotes around it
    if (!s || s.length > 1000 || s.includes('\0') || !path.isAbsolute(s)) throw bad('Type the whole path, such as C:\\Users\\you\\my-project.');
    if (/^[\\/]{2}/.test(s)) throw bad('Network folders cannot be used here.');
    let r;
    try { r = fs.realpathSync.native(path.resolve(s)); } catch { throw bad('That folder does not exist.', 404); }
    if (!isDir(r)) throw bad('That is a file, not a folder.');
    if (locked(r)) throw bad('That folder is protected: JARVIS keeps its logins there, or it belongs to the system.', 403);
    return path.resolve(s);
  }
  // ponytail: asks every drive letter each time; a disconnected network drive can make that slow
  const drives = () => (process.platform === 'win32' ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `${c}:\\`).filter((d) => fs.existsSync(d)) : ['/']);

  const picked = () => { const f = saved().folder; return typeof f === 'string' && isDir(f) ? f : null; };
  const extras = (main) => folderList(saved().extras?.[main]);
  const setExtras = (main, list) => { const j = saved(); save({ ...j, extras: { ...j.extras, [main]: list } }); return { folders: list }; };

  return {
    picked,
    extras,
    set(raw) {
      const folder = check(raw);
      const j = saved();
      const recent = [j.folder, ...(j.recent ?? [])].filter((f, i, all) => f && f !== folder && all.indexOf(f) === i).slice(0, MAX_RECENT);
      save({ ...j, folder, recent });
      return { folder };
    },
    add(main, raw) {
      const folder = check(raw);
      const list = extras(main);
      if (within(folder, main, process.platform)) throw bad('That folder is already inside the project.');
      if (list.includes(folder)) throw bad('That folder was added already.');
      if (list.length >= MAX_EXTRA) throw bad(`A project takes at most ${MAX_EXTRA} added folders.`);
      return setExtras(main, [...list, folder]);
    },
    remove: (main, folder) => setExtras(main, extras(main).filter((f) => f !== folder)),
    // one level of folder names; '' is the list of drives
    browse(raw) {
      const recent = folderList(saved().recent);
      if (!String(raw ?? '')) return { path: '', parent: null, folders: drives().map((d) => ({ name: d, path: d })), more: 0, recent };
      const folder = check(raw);
      let entries;
      try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { throw bad('That folder cannot be read.', 403); }
      const all = entries.filter((e) => e.isDirectory() && e.name !== '.git').map((e) => ({ name: e.name, path: path.join(folder, e.name) })).filter((e) => !locked(e.path));
      all.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const up = path.dirname(folder);
      return { path: folder, parent: up === folder ? '' : up, folders: all.slice(0, MAX_LIST), more: Math.max(0, all.length - MAX_LIST), recent };
    },
    // what the menu needs to know about a project folder
    info(main) {
      let github = { why: 'This folder is not a git repository.' };
      try { github = githubPage(fs.readFileSync(path.join(main, '.git', 'config'), 'utf8')); } catch { /* not a repository */ }
      return { folders: extras(main), github: github.url ?? null, githubWhy: github.why ?? null };
    },
  };
}
