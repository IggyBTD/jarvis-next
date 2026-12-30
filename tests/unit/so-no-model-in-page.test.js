// The server is the only brain (docs/decisions.md, SO): nothing in the page asks a model, or LM Studio, anything itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../server/core/config.js';

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')).map((f) => path.join(ROOT, f));

test('no file of the page holds the address of a model server', () => {
  const all = [...files(path.join(ROOT, 'src')), ...pages].filter((f) => /\.(js|mjs|html|json|css)$/.test(f) && !f.includes(`${path.sep}icons${path.sep}sets`));
  assert.ok(all.length > 100 && pages.length >= 4);
  for (const f of all) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /chat\/completions|:1234\b|\/api\/v1\/models|\/v1\/models/, path.relative(ROOT, f));
});
