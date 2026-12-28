// What stands in for an artifact while it is being written: the page that is coming, drawn as blank lines and blocks, with one highlight
// rolling over them (skeleton.css). Small under its card in the chat; as a whole page in the panel (whiteboard.js, openSkeleton).
// A block is [x, width], both in percent of the skeleton. x is also what keeps the highlight one single band: every block shows its own
// window on the same moving band. The same string on every paint, so the page keeps the nodes and the highlight never starts over.
const row = (height, ...blocks) => ({ height, blocks });
const para = (...widths) => widths.map((w) => row(12, [0, w]));
const cards = (height) => row(height, [0, 31], [34.5, 31], [69, 31]);
const bars = (height, ...sizes) => ({ height, kind: 'bars', blocks: sizes.map((h, i) => [i * (100 / sizes.length) + 1, 100 / sizes.length - 2, h]) });
const cells = (height, ...widths) => ({ height, kind: 'cells', blocks: widths.map((w, i) => [i * 25, w]) });
const flow = () => ({ height: 56, kind: 'flow', blocks: [[0, 24], [24, 14], [38, 24], [62, 14], [76, 24]] });
const gap = { height: 8, blocks: [] };

const SMALL = {
  page: [row(16, [0, 14], [74, 10], [88, 12]), row(24, [0, 56]), ...para(82, 64), cards(56)],
  chart: [bars(168, 45, 70, 90, 60, 45, 90, 70)],
  table: [cells(16, 14, 16, 12, 10), cells(12, 20, 12, 16, 8), cells(12, 16, 18, 12, 10), cells(12, 21, 14, 10, 8), cells(12, 15, 16, 17, 10), cells(12, 19, 11, 13, 8)],
  doc: [row(20, [0, 42]), ...para(100, 94, 72), gap, ...para(98, 56)],
  code: [row(12, [0, 34]), row(12, [6, 46]), row(12, [6, 30], [38, 18]), row(12, [12, 52]), row(12, [6, 22]), row(12, [0, 10])],
  diagram: [flow()],
};
const BIG = {
  page: [row(20, [0, 14], [64, 9], [76, 9], [88, 12]), gap, row(40, [0, 62]), ...para(84, 70), row(32, [0, 18], [21, 18]), gap, cards(144), gap, row(24, [0, 38]), ...para(100, 96, 98, 61), gap, row(200, [0, 48], [52, 48]), ...para(92, 97, 54)],
  chart: [row(24, [0, 38]), row(12, [0, 24]), gap, bars(320, 38, 52, 47, 68, 60, 82, 74, 95), gap, row(12, [2, 8], [27, 8], [52, 8], [77, 8])],
  table: [cells(16, 12, 16, 10, 14), gap, ...[[19, 12, 16, 8], [15, 18, 12, 10], [21, 14, 9, 8], [16, 16, 17, 11], [20, 11, 13, 8], [14, 17, 10, 12], [18, 13, 15, 9], [21, 15, 11, 8]].map((w) => cells(12, ...w))],
  doc: [row(32, [0, 54]), row(12, [0, 26]), gap, ...para(100, 96, 98, 72), gap, row(20, [0, 36]), ...para(97, 100, 93, 48), gap, row(20, [0, 30]), ...para(99, 95, 64)],
  code: [[0, 28], [0, 36], [0, 0], [0, 44], [5, 38], [5, 52], [10, 46], [10, 34], [5, 18], [0, 8], [0, 0], [0, 40], [5, 58], [5, 42], [10, 50], [5, 26], [0, 8]].map((b) => (b[1] ? row(12, b) : gap)),
  diagram: [row(20, [0, 34]), gap, flow(), gap, gap, flow(), gap, row(12, [0, 46])],
};
const KIND = { html: 'page', react: 'page', chart: 'chart', table: 'table', markdown: 'doc', svg: 'diagram', mermaid: 'diagram', code: 'code' };
const NOUN = { page: 'page', chart: 'chart', table: 'table', doc: 'document', diagram: 'diagram', code: 'code' };

export const skeletonNoun = (type) => NOUN[KIND[type] ?? 'doc'];

export function skeletonHtml(type, { page = false } = {}) {
  const kind = KIND[type] ?? 'doc';
  const rows = (page ? BIG : SMALL)[kind].map((r, i) => `<span class="as-row${r.kind ? ` as-${r.kind}` : ''}" style="--row:${i};height:${r.height}px">${
    r.blocks.map(([x, w, h]) => `<i style="--x:${+x.toFixed(2)};--w:${+w.toFixed(2)}${h ? `;height:${h}%` : ''}"></i>`).join('')}</span>`).join('');
  return `<div class="art-skel${page ? ' is-page' : ''}" data-kind="${kind}" role="status" aria-label="Making an artifact"><div class="as-body" aria-hidden="true">${rows}</div></div>`;
}
