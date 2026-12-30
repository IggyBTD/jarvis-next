// Skills: loose files in skills/<name>/SKILL.md (shared/skill-file.js). The Rust side lists the files; everything else is here and
// pure except loadSkills. The model sees the names and descriptions each turn and loads a body with the
// use_skill action; the user runs one with /skill <name> or /<name>.
import { parseSkill } from '../../shared/skill-file.js';
export { parseSkill, skillPrompt } from '../../shared/skill-file.js';

let skills = [];
let fromServer = null; // the server's list, once it has sent one (setServerSkills)
const known = () => fromServer ?? skills;
export const getSkills = () => known().map(({ name, description }) => ({ name, description }));
export const findSkill = (name) => known().find((s) => s.name === String(name).toLowerCase().replace(/^\//, ''));

export async function loadSkills() {
  if (!window.__TAURI_INTERNALS__) { skills = []; return 0; }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const files = await invoke('skills_list');
    skills = files.map((f) => parseSkill(f.text, f.dir)).filter(Boolean);
  } catch (e) {
    console.warn('[jarvis] skills unavailable:', e);
    skills = [];
  }
  return skills.length;
}

// For the system prompt: names and one-line descriptions only, so the list stays cheap.
export function skillsContext() {
  if (!skills.length) return '';
  return `<skills>\nSkills you can load with use_skill when the task matches:\n${skills.map((s) => `- ${s.name}: ${s.description}`).join('\n')}\n</skills>`;
}

// With the server on, it reads the folder and fills in /<name> itself: the app only needs the names, for the "/" menu and /skills.
export const setServerSkills = (list) => { fromServer = Array.isArray(list) ? list : null; };
