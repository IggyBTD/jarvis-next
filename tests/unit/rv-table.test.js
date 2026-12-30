// From the review of 2026-12-29 (docs/decisions.md, RV).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTable, queryTable } from '../../shared/table.js';
import { docx, xlsx, pdf } from '../../shared/doc-write.js';

test('a column of 200,000 rows is added up', () => {
  const table = makeTable([['amount'], ...Array.from({ length: 200_000 }, () => ['1.5'])]);
  assert.equal(queryTable(table, { calc: 'sum amount' }).rows[0][0], 300_000);
});

test('a cell with a long run of spaces does not stall the reading', () => {
  const started = performance.now();
  makeTable([['a'], [`x${' '.repeat(100_000)}y`]]);
  assert.ok(performance.now() - started < 3000);
});

test('a long table is written to a Word file, a PDF and a sheet', () => {
  const rows = Array.from({ length: 140_000 }, (_, i) => `| ${i} |`).join('\n');
  const md = `| n |\n|---|\n${rows}`;
  assert.ok(docx(md).length > 0);
  assert.ok(pdf(md).length > 0);
  assert.ok(xlsx(`n\n${Array.from({ length: 140_000 }, (_, i) => i).join('\n')}`).length > 0);
});
