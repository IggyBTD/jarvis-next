// Whose logo stands for what (the files: src/assets/brands): the connected services by the names of their tools, and the websites whose own
// logo is bundled. The files are written by hand after the marks as the Iconify "logos" set draws them; Outlook and DuckDuckGo are simplified for 22 px.
export const logoUrl = (id) => new URL(`../assets/brands/${id}.svg`, import.meta.url).href;
export const isMono = (id) => ['apple', 'github', 'notion'].includes(id); // one-colour marks: shown as a mask in the text colour

// The marks fill their squares unequally: a full square is drawn smaller and a flat cloud larger, so that all look the same size. Share of the disc.
export const logoSize = (id) => ({ 'google-calendar': 0.46, microsoft: 0.46, outlook: 0.5, duckduckgo: 0.5, onedrive: 0.62, icloud: 0.62 })[id] ?? 0.54;

// company -> what of it -> [the word under it, its logo]
export const SERVICES = {
  google: { mail: ['Gmail', 'gmail'], calendar: ['Google Calendar', 'google-calendar'], drive: ['Google Drive', 'google-drive'] },
  microsoft: { mail: ['Outlook', 'outlook'], calendar: ['Outlook Calendar', 'outlook'], drive: ['OneDrive', 'onedrive'] },
  apple: { mail: ['iCloud Mail', 'icloud'], calendar: ['Apple Calendar', 'apple'] },
};

// Only names that belong to the company: a site anyone can register or write on (google.xyz, a page on notion.site) shows its own icon.
const HOSTS = [[/^(mail\.google|gmail)\.com$/, 'gmail'], [/^calendar\.google\.com$/, 'google-calendar'], [/^(drive|docs|sheets|slides)\.google\.com$/, 'google-drive'], [/^google\.(com|es|fr|co\.uk)$/, 'google'],
  [/^outlook\.(com|live\.com|office\.com|office365\.com|cloud\.microsoft)$/, 'outlook'], [/^onedrive\.(com|live\.com)$/, 'onedrive'], [/^(microsoft|office)\.com$/, 'microsoft'],
  [/^icloud\.com$/, 'icloud'], [/^apple\.com$/, 'apple'], [/^(gist\.)?github\.com$/, 'github'], [/(^|\.)notion\.(so|com)$/, 'notion'], [/^([a-z]+\.)?duckduckgo\.com$/, 'duckduckgo']];
export const siteLogo = (host) => HOSTS.find(([re]) => re.test(host))?.[1] ?? null;

// The site of an address as it is written under its sign: "https://www.bbc.co.uk/news" -> "bbc.co.uk"; '' for what is no website.
export function hostOf(address) {
  let url;
  try { url = new URL(/^[a-z][a-z\d+.-]*:(?!\d)/i.test(address ?? '') ? address : `https://${address ?? ''}`); } catch { return ''; }
  return /^https?:$/.test(url.protocol) && !url.host.includes('%') ? url.host.replace(/^www\./, '') : '';
}
