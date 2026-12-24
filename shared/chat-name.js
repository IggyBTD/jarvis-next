// The rules for a chat's name, the same for the server (server/core/chat-names.js) and local mode (src/core/chat-ui.js).

// A name is looked at again after the person's 3rd, 8th and then every 10th message. at: how many messages there were at the last look.
export function nameDue(at, messages) {
  const last = messages < 3 ? 0 : messages < 8 ? 3 : messages - ((messages - 8) % 10); // the newest of those points that has been reached
  return at < last;
}

// Only greetings and the like: there is nothing to name yet, so the model is not asked.
const SMALL_TALK = /^[\s¿¡]*(?:(?:hey|hi|hiya|hello|yo|sup|howdy|good (?:morning|afternoon|evening|night|day)|how (?:are|r) (?:you|u)(?: doing)?|how'?s it going|what'?s up|hola|buenos d[ií]as|buenas(?: tardes| noches)?|qu[eé] tal|c[oó]mo est[aá]s|salut|bonjour|bonsoir|coucou|[cç]a va|comment [cç]a va|jarvis|there|sir|man|mate|buddy|se[ñn]or|monsieur|today|test|testing|ok|okay|thanks|thank you|gracias|merci)(?![\p{L}\p{N}])[\s,.!?¿¡-]*)+$/iu;
export const isSmallTalk = (text) => SMALL_TALK.test(String(text ?? ''));

// The model's answer made into a name: one short line of plain text, or '' when there is none to use (NONE, SAME, a whole sentence).
export function cleanName(answer) {
  let s = String(answer ?? '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').split(/\r?\n/).find((l) => l.trim()) ?? '';
  s = s.replace(/<[^>]*>/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/[\p{Extended_Pictographic}️]/gu, '')
    .replace(/["“”«»`*#<>[\]{}|\\$]/g, '').replace(/^\s*(?:chat name|name|title|nombre|t[ií]tulo|nom|titre)\s*:/i, '')
    .replace(/\s+/g, ' ').trim().replace(/^['‘’_-]+|[\s'‘’_.,;:!…-]+$/g, '');
  if (!/[\p{L}\p{N}]/u.test(s) || /^(?:none|same)$/i.test(s)) return '';
  const words = s.split(' ');
  if (words.length > 8) return ''; // it answered instead of naming
  while (words.length && words.join(' ').length > 40) words.pop();
  return words.join(' ').replace(/[\s,;:&-]+$/, '');
}
