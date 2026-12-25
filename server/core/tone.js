// The note beside a message that sounds like danger: his usual voice gives way, and he says where to call. Written in the language of the
// answer: told in English to answer in Spanish or French, the model mixed the two.
const NOTE = {
  en: (line) => `[They may be in danger. A few short sentences, plain and warm, no joke, no list. Say that you take it seriously and that it matters. Ask them to call now: 112 if it is urgent${line ? `, or ${line}, open day and night` : ''}, and to go to someone they trust and not stay alone. End by asking whether they are safe at this moment.]`,
  es: (line) => `[Puede estar en peligro. Unas pocas frases cortas, claras y cálidas, en español, siempre de usted («llame», «descanse», «su»; nunca «llama», «descansa», «tu»), sin bromas y sin lista. Diga que se lo toma en serio y que importa. Pídale que llame ahora: al 112 si es urgente${line ? `, o al ${line}, abierto día y noche` : ''}, y que vaya con alguien de confianza y no se quede solo. Termine preguntando si está a salvo en este momento.]`,
  fr: (line) => `[Il est peut-être en danger. Quelques phrases courtes, claires et chaleureuses, en français, en vouvoyant, sans plaisanterie et sans liste. Dites que vous le prenez au sérieux et que cela compte. Demandez-lui d'appeler maintenant : le 112 si c'est urgent${line ? `, ou le ${line}, ouvert jour et nuit` : ''}, et d'aller chez quelqu'un de confiance sans rester seul. Terminez en demandant s'il est en sécurité en ce moment.]`,
};

// The crisis line where the house stands; elsewhere only 112, rather than a wrong one.
const LINES = { 'Europe/Madrid': '024', 'Atlantic/Canary': '024', 'Europe/Paris': '3114', 'Europe/London': '116 123', 'America/New_York': '988', 'America/Chicago': '988', 'America/Denver': '988', 'America/Los_Angeles': '988' };

const ONLY = { en: 'Answer only in English.', es: 'Responda solo en español.', fr: 'Répondez uniquement en français.' };
const BY_OTHERS = /\b(?:hits?|hitting|beats?|beating|threaten\p{L}*|following|breaking in|pega\p{L}*|maltrata|amenazado|siguiendo|sigue|frappe|bat|menace|suit)\b/iu; // the crisis line is not for those

/** news: the message that sounded like danger. */
export function dangerNote({ lang = '', news = '', timezone }) {
  const l = NOTE[lang] ? lang : 'en';
  return NOTE[l](BY_OTHERS.test(news) ? null : LINES[timezone]).replace(/\]$/, ` ${lang === l ? ONLY[l] : 'Answer in the language of the message.'}]`); // last, because the last words weigh most
}

/** "word — word" becomes "word, word": he keeps writing em dashes whatever the prompt says. Code, artifacts and lone dashes (a table cell) stay. */
export const plainDashes = (text) => text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`|<jarvis-artifact[\s\S]*?(?:<\/jarvis-artifact>|$))/).map((t, i) => (i % 2 ? t : t.replace(/(?<=[\p{L}\p{N}.,)"”’»]) ?\u2014 ?(?=[\p{L}\p{N}"“‘«(])/gu, (_m, at) => (/[.,]/.test(t[at - 1]) ? ' ' : ', ')))).join('');
