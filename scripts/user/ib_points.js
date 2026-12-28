// IB Diploma total out of 45 and whether the points and grades meet the conditions for the award (ibo.org, DP passing criteria, read 2026-12).
// Pure: no imports, no files, no network.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`]?.trim() || undefined;
// core points: rows the Extended Essay, columns TOK, both A to D; an E in either is a fail
const POINTS = [[3, 3, 2, 2], [3, 2, 2, 1], [2, 2, 1, 0], [2, 1, 0, 0]];

function grades(name) {
  const parts = (arg(name) ?? '').split(/[\s,;/+]+/).filter(Boolean);
  if (!parts.length) throw new Error(`${name} is needed: its grades from 1 to 7, like 6,6,7`);
  return parts.map((g) => { if (!/^[1-7]$/.test(g)) throw new Error(`${name}: "${g.slice(0, 20)}" is not a grade from 1 to 7`); return Number(g); });
}
function letter(name) {
  const g = arg(name)?.toUpperCase();
  if (g !== undefined && !/^[A-E]$/.test(g)) throw new Error(`${name} must be a grade from A to E`);
  return g;
}
const sum = (v) => v.reduce((a, b) => a + b, 0);

function main() {
  const hl = grades('hl'), sl = grades('sl'), tok = letter('tok'), ee = letter('ee');
  if (hl.length + sl.length !== 6 || hl.length < 3 || hl.length > 4) throw new Error(`a diploma has 6 subjects, 3 or 4 of them HL: this is ${hl.length} HL and ${sl.length} SL`);
  const all = [...hl, ...sl], subjects = sum(all), hlPoints = sum([...hl].sort((a, b) => b - a).slice(0, 3)), slPoints = sum(sl), slNeed = sl.length === 2 ? 5 : 9;
  const failed = [tok, ee].includes('E'), known = failed || (tok && ee);
  const core = known ? (failed ? 0 : POINTS['ABCD'.indexOf(ee)]['ABCD'.indexOf(tok)]) : null;
  const not = [];
  if (tok === 'E') not.push('E in TOK');
  if (ee === 'E') not.push('E in the Extended Essay');
  if (all.includes(1)) not.push('a grade 1');
  if (all.filter((g) => g === 2).length > 2) not.push('more than two grades 2');
  if (all.filter((g) => g <= 3).length > 3) not.push('more than three grades of 3 or below');
  if (hlPoints < 12) not.push(`HL ${hlPoints} points, 12 needed${hl.length === 4 ? ' (the best three count)' : ''}`);
  if (slPoints < slNeed) not.push(`SL ${slPoints} points, ${slNeed} needed`);
  const top = subjects + (core ?? 3);
  if (top < 24) not.push(`at most ${top} points, 24 needed`);
  const out = { subjects, core_points: core, total: core === null ? null : subjects + core, out_of: 45, hl_points: hlPoints, sl_points: slPoints };
  if (core === null) out.total_range = [subjects, subjects + 3];
  out.diploma = not.length ? false : core !== null ? true : subjects < 24 ? 'depends on TOK and the Extended Essay' : 'yes, unless TOK or the Extended Essay gets an E';
  if (not.length) out.not_met = not;
  out.note = `CAS must be completed too${core === null ? '; give tok and ee (A to E) for the core points' : ''}`;
  return out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
