// One SKILL.md: YAML-ish frontmatter with name and description, then the instructions. Used by the server (server/core/skills.js)
// and by the app without the server (src/core/skills.js).
const MAX_BODY = 12000;

// "---\nname: x\ndescription: y\n---\nbody". Returns null when there is no usable name.
export function parseSkill(text, dir = '') {
  const m = String(text).replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta = {};
  let body = String(text);
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
      if (kv) meta[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, '');
    }
    body = m[2];
  }
  const name = (meta.name || dir).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
  if (!name) return null;
  return { name, description: meta.description || '', body: body.trim().slice(0, MAX_BODY) };
}

// What /<name> <task> asks of the model.
export const skillPrompt = (skill, task) => `Follow the skill "${skill.name}":\n\n${skill.body}${task ? `\n\nTask: ${task}` : ''}`;
