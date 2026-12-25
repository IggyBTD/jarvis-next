// What stands in for an artifact while it is being written: the rough shape of the kind that is coming, with a highlight rolling over it
// (diagram.css). The same string on every paint, so the page keeps the node and the highlight runs on without starting over.
const SHAPE = { html: ['page', 6], react: ['page', 6], chart: ['chart', 7], table: ['table', 12], markdown: ['doc', 6], svg: ['diagram', 5], mermaid: ['diagram', 5], code: ['code', 7] };

export function skeletonHtml(type) {
  const [kind, blocks] = SHAPE[type] ?? SHAPE.markdown;
  return `<div class="art-skel" data-kind="${kind}" role="status" aria-label="Making an artifact"><div class="as-body" aria-hidden="true">${'<i></i>'.repeat(blocks)}</div></div>`;
}
