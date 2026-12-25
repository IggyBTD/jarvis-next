// Sets the PIN that locks the chats (server/core/chat-lock.js). The PIN is read from standard input, so it is in no command line:
//   node scripts/chat-lock.js          then type the PIN and press Enter
//   node scripts/chat-lock.js --off    removes the lock
// The running server reads the file each time, so there is nothing to restart once it has the lock code.
import readline from 'node:readline';
import { loadConfig } from '../server/core/config.js';
import { createChatLock } from '../server/core/chat-lock.js';

const lock = createChatLock({ dataDir: loadConfig({ only: ['machines.json'] }).dataDir });
if (process.argv.includes('--off')) {
  lock.setByOwner(null);
  console.log('The chat lock is off.');
} else if (process.argv.length > 2) {
  console.error('The PIN is not given as an argument. Run without one and type it.');
  process.exit(1);
} else {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  if (process.stdin.isTTY) { process.stdout.write('New PIN (4 to 12 digits): '); rl._writeToOutput = () => {}; } // not shown while typed
  const pin = await new Promise((ok) => { rl.once('line', ok); rl.once('close', () => ok('')); });
  rl.close();
  const out = lock.setByOwner(pin.trim());
  console.log(`${process.stdin.isTTY ? '\n' : ''}${out.ok ? 'The chats are locked with the new PIN.' : out.reason}`);
  process.exitCode = out.ok ? 0 : 1;
}
