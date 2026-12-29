// A log that cannot grow for ever: past MAX the file is kept as name.1 (the older ones move up, KEEP in all) and emptied in place. In place,
// because the launcher sends a program's own output to the same file (launch-app.js `background`): a renamed file would go on being written to.
import fs from 'node:fs';
import path from 'node:path';

export const LOG_MAX = 5 * 1024 * 1024;
export const LOG_KEEP = 3;

/** Moves the log aside when it is over `max`. Never throws: a log must not stop what it logs. -> true when it did */
export function rollLog(file, { max = LOG_MAX, keep = LOG_KEEP } = {}) {
  try {
    if (fs.statSync(file).size <= max) return false;
    for (let n = keep - 1; n >= 1; n--) if (fs.existsSync(`${file}.${n}`)) fs.renameSync(`${file}.${n}`, `${file}.${n + 1}`);
    fs.copyFileSync(file, `${file}.1`);
    fs.truncateSync(file, 0);
    return true;
  } catch { return false; }
}

/** -> log(line): one line with its time, to stderr and to the file. also: other logs in the folder this program fills (its own output). */
export function createLog(file, { max = LOG_MAX, keep = LOG_KEEP, also = [], every = 500, err = process.stderr, now = () => new Date() } = {}) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch { /* the first write says nothing either: keep running */ }
  // When the launcher already sends stderr to this very file, a line written to both would stand there twice.
  let same = false;
  try { const a = fs.fstatSync(err.fd, { bigint: true }), b = fs.statSync(file, { bigint: true }); same = a.isFile() && a.ino === b.ino && a.dev === b.dev; } catch { /* a terminal, or no file yet */ }
  const roll = () => { for (const f of [file, ...also]) rollLog(f, { max, keep }); };
  roll();
  let n = 0;
  return (line) => {
    const l = `${now().toISOString()} ${line}\n`;
    err.write(l);
    if (!same) { try { fs.appendFileSync(file, l); } catch { /* disk full: keep running */ } }
    if (++n % every === 0) roll();
  };
}
