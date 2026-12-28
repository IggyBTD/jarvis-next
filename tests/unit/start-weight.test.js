// What starts with a page: the big libraries come when they are first needed, not with the page (docs/decisions.md SP-01, SP-02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../server/core/config.js';

const HEAVY = ['mathlive', 'three', 'globe.gl', 'mermaid', 'chart.js', 'pdfjs-dist', '@xterm/xterm'];
function reached(entry) {
  const files = new Set(), packages = new Set();
  (function walk(f) {
    if (files.has(f) || !/\.js$/.test(f)) return;
    files.add(f);
    for (const [, from] of fs.readFileSync(f, 'utf8').matchAll(/^\s*(?:import|export)\s(?:[^'"();]*?\sfrom\s*)?['"]([^'"]+)['"]/gm)) {
      if (from.startsWith('.')) walk(path.resolve(path.dirname(f), from)); else packages.add(from);
    }
  })(path.join(ROOT, entry));
  return { files, packages };
}

for (const entry of ['src/nodes/main.js', 'src/main.js', 'src/mobile/main.js']) {
  test(`${entry} starts without the big libraries`, () => {
    const { files, packages } = reached(entry);
    assert.ok(files.size > 20 && packages.has('marked'), 'the imports were followed');
    assert.deepEqual(HEAVY.filter((h) => [...packages].some((p) => p === h || p.startsWith(`${h}/`))), []);
  });
}
