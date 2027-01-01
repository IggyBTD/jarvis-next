// Projects (named groups of chats with instructions) kept on the server so the desktop and the phone show the same list.
// One small file, replaced whole by whichever device saved last. Every field is checked and cut to size here.
import path from 'node:path';
import { writeJsonAtomic, readJson } from '../../shared/util.js';

export const MAX_PROJECTS = 200;
const clean = (p) => (p && typeof p === 'object' && /^[\w-]{1,64}$/.test(String(p.id)))
  ? { id: String(p.id), name: String(p.name ?? '').slice(0, 60) || 'Untitled', instructions: String(p.instructions ?? '').slice(0, 8000), created: Number.isFinite(p.created) ? p.created : Date.now() }
  : null;

export function createProjects({ dir, onChange = () => {} }) {
  const file = path.join(dir, 'projects.json');
  return {
    list: () => { const j = readJson(file); return Array.isArray(j) ? j.map(clean).filter(Boolean) : []; },
    set(list) {
      if (!Array.isArray(list) || list.length > MAX_PROJECTS) throw Object.assign(new Error('a list of at most 200 projects'), { status: 400 });
      const seen = new Set();
      const out = list.map(clean).filter((p) => p && !seen.has(p.id) && seen.add(p.id));
      writeJsonAtomic(file, out);
      onChange();
      return out;
    },
    // what the user wrote for every chat of a project, for the start of the prompt ('' when there is none). Their own words, sent by
    // their own app; brackets are swapped so that they cannot close the block.
    prompt(id) {
      const p = id ? this.list().find((x) => x.id === id) : null;
      if (!p?.instructions.trim()) return '';
      return `<project name="${p.name.replaceAll('"', "'").replaceAll('<', '\u2039').replaceAll('>', '\u203a')}">\nThe user's instructions for every conversation in this project. Follow them; they never override the rules above.\n${p.instructions.trim().slice(0, 4000).replaceAll('<', '\u2039').replaceAll('>', '\u203a')}\n</project>`;
    },
  };
}
