// The skills folder of this install: skills/<name>/SKILL.md, written by the owner and by nobody else (no tool writes there, see
// writablePath in agent/registry/common.js). Their text is trusted like the prompt, so it is read from this one folder only, and a
// name the model or the person gives is only ever looked up in what was read: it is never made into a path.
import fs from 'node:fs';
import path from 'node:path';
import { parseSkill, skillPrompt } from '../../shared/skill-file.js';

// every skill's line stands in every prompt
const MAX_SKILLS = 40, MAX_DESCRIPTION = 200, MAX_FILE = 64 * 1024;

export function createSkills({ dir }) {
  const read = () => {
    const found = new Map();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* no folder, no skills */ }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!e.isDirectory() || found.size >= MAX_SKILLS) continue; // a link is not a folder here: it could lead anywhere
      try {
        const file = path.join(dir, e.name, 'SKILL.md');
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.size > MAX_FILE) continue;
        const skill = parseSkill(fs.readFileSync(file, 'utf8'), e.name);
        if (skill && !found.has(skill.name)) found.set(skill.name, { ...skill, description: skill.description.replace(/\s+/g, ' ').slice(0, MAX_DESCRIPTION) });
      } catch { /* a folder without the file, or one that cannot be read */ }
    }
    return found;
  };
  const list = () => [...read().values()].map(({ name, description }) => ({ name, description }));
  const find = (name) => read().get(String(name).toLowerCase().replace(/^\//, '')) ?? null;
  const chats = new WeakMap(); // conversation -> its lines

  return {
    list,
    find,
    // For the stable start of the prompt: the same text on every turn of one chat, whatever changes in the folder meanwhile (L-08).
    prompt(conv) {
      if (!chats.has(conv)) {
        const lines = list().map((s) => `- ${s.name}: ${s.description}`);
        chats.set(conv, lines.length ? `<skills>\nSkills the user wrote. When a task matches one, load it with use_skill before you start:\n${lines.join('\n')}\n</skills>` : '');
      }
      return chats.get(conv);
    },
    // "/name task" as the person typed it: the skill and the task, or null when no skill has that name
    typed(text) {
      const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(String(text).trim());
      const skill = m && find(m[1]);
      return skill ? { name: skill.name, body: skill.body, task: (m[2] ?? '').trim() } : null;
    },
  };
}

// A message that ran a skill keeps the person's own words (the app shows them, the memory learns from them); the request gets the skill.
export const withSkill = ({ skill, ...m }) => (skill ? { ...m, content: skillPrompt(skill, skill.task) } : m);

export function registerSkillTools(router, skills) {
  router.register({
    name: 'use_skill', category: 'meta', tier: 'T0', alwaysOn: true,
    trusted: true, // the owner's own instructions, not somebody else's text: the router does not wrap them
    description: 'Load the full instructions of a skill listed in <skills>, then follow them.',
    params: { type: 'object', properties: { name: { type: 'string', maxLength: 80 } }, required: ['name'], additionalProperties: false },
    available: () => skills.list().length > 0,
    handler({ name }) {
      const skill = skills.find(name);
      return skill ? { name: skill.name, instructions: skill.body } : { error: `there is no skill called that. There are: ${skills.list().map((s) => s.name).join(', ')}` };
    },
  });
}
