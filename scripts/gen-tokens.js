// Creates any missing token files in data/tokens/ (ui, pc, mac), 256 bits each, mode 600, and on the PC the server's signing key.
//   node scripts/gen-tokens.js            create missing tokens
//   node scripts/gen-tokens.js --rotate ui|pc|mac [--grace-minutes 60]   new token, old one valid for the grace period
//   node scripts/gen-tokens.js --rotate server-key   new signing key at once: then restart JARVIS on the PC and run node scripts/update.js on the Mac
// server-key.pem stays on the PC. The Mac needs only server-key.pub, which update.js brings.
// Copy mac.token and ui.token to the Mac by hand. Tokens are never printed.
import { loadConfig, tokenPath } from '../server/core/config.js';
import { generateTokens, rotateToken } from '../server/core/auth.js';
import { isMain } from '../shared/util.js';
import { ensureServerKey } from '../shared/server-proof.js';
import path from 'node:path';

if (isMain(import.meta.url)) {
  const cfg = loadConfig({ only: ['machines.json'] });
  const i = process.argv.indexOf('--rotate');
  if (i !== -1) {
    const name = process.argv[i + 1];
    if (name === 'server-key') {
      ensureServerKey(cfg.dataDir, { rotate: true });
      console.log('New server key. Restart JARVIS on the PC now, then on the Mac: node scripts/update.js. Until then the Mac refuses coding work, approvals and terminals.');
      process.exit(0);
    }
    if (name !== 'ui' && !cfg.machines.machines[name]) { console.error('Use --rotate ui, pc, mac or server-key.'); process.exit(1); }
    const g = process.argv.indexOf('--grace-minutes');
    rotateToken(cfg, name, { graceMs: (g === -1 ? 60 : Number(process.argv[g + 1])) * 60_000 });
    console.log(`Rotated the ${name} token. The old one keeps working for the grace period. Copy the new file to the clients.`);
  } else {
    const made = generateTokens(cfg);
    if (process.platform === cfg.machines.machines.pc.os && ensureServerKey(cfg.dataDir).made) made.push('server-key'); // the server's, so not on the Mac
    console.log(made.length ? `Created: ${made.join(', ')}` : 'All tokens already exist.');
  }
  console.log(`Token folder: ${path.dirname(tokenPath(cfg, 'pc'))}`);
}
