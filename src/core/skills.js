// The names of the skills, for the "/" menu and /skills. The server reads the folder (skills/<name>/SKILL.md) and fills in /<name> itself;
// the list comes with its `state` message.
let skills = [];
export const getSkills = () => skills.map(({ name, description }) => ({ name, description }));
export const findSkill = (name) => skills.find((s) => s.name === String(name).toLowerCase().replace(/^\//, ''));
export const setServerSkills = (list) => { skills = Array.isArray(list) ? list : []; };
