// The user's own instructions in local mode (JARVIS server off): kept in this browser, sent after the system prompt. With the server on,
// the server adds the same kind of text itself (data/profile.md), so this is not used.
export const LOCAL_PERSONAL_KEY = 'jarvis.personal';
export function localPersonal() {
  try { return (localStorage.getItem(LOCAL_PERSONAL_KEY) ?? '').trim().slice(0, 3000); } catch { return ''; }
}
