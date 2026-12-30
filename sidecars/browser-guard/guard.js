// The browser sidecar's rules, as pure functions: which addresses may be opened, which clicks look like a submit, which fields may
// never be typed into. The sidecar enforces these itself; the router's gate is a second layer, not the only one.
import dns from 'node:dns/promises';
import net from 'node:net';

const toInt = (ip) => ip.split('.').reduce((x, y) => x * 256 + Number(y), 0);
const PRIV = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]];
const inCidr = (ip, [base, bits]) => { const size = 2 ** (32 - bits); const s = toInt(base); const x = toInt(ip); return x >= s && x < s + size; };

// True for any address that is not a normal public one: loopback, private, link-local (cloud metadata), CGNAT, multicast,
// unique-local IPv6, and IPv4 hidden inside IPv6 (mapped, 6to4 style forms).
export function isPrivateAddress(ip) {
  let a = String(ip).replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIPv6(a)) { try { a = new URL(`http://[${a}]/`).hostname.slice(1, -1); } catch { return true; } } // one spelling for each address
  const mapped = a.match(/^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/) ?? a.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapped) a = mapped[2] ? `${parseInt(mapped[1], 16) >> 8}.${parseInt(mapped[1], 16) & 255}.${parseInt(mapped[2], 16) >> 8}.${parseInt(mapped[2], 16) & 255}` : mapped[1];
  if (net.isIPv4(a)) return PRIV.some((c) => inCidr(a, c));
  // Of IPv6 only global unicast (2000::/3) is public, and of that not the ranges that are special or carry an IPv4 address inside:
  // 2001::/23 (Teredo among them), 2001:db8::/32 and 3fff::/20 (documentation), 2002::/16 (6to4)
  if (net.isIPv6(a)) {
    const [first, second = 0] = a.split(':', 2).map((g) => parseInt(g || '0', 16));
    return !(first >= 0x2000 && first < 0x4000) || first === 0x2002 || (first === 0x2001 && (second < 0x200 || second === 0xdb8)) || (first === 0x3fff && second < 0x1000);
  }
  return true; // not an address we understand: treat as unsafe
}

// One lookup per name for 30 seconds, shared by everyone who asks meanwhile: a page asks for a hundred things from ten hosts, and the lookups of
// Node share a handful of threads. The proxy connects only to the addresses of the answer it checked, so a remembered one is as safe as a new one.
const names = new Map();
export function lookup(host) {
  const had = names.get(host);
  if (had && Date.now() - had.at < 30_000) return had.answer;
  if (names.size > 2000) names.clear();
  const answer = dns.lookup(host, { all: true });
  names.set(host, { at: Date.now(), answer });
  answer.catch(() => names.delete(host));
  return answer;
}

// "evil.com." is evil.com
const undotted = (s) => String(s).replace(/\.+$/, '');
export const hostMatches = (host, list) => list.some((d) => undotted(host) === undotted(d) || undotted(host).endsWith(`.${undotted(d)}`));

/**
 * Decides whether a page may open `raw`. Returns { ok: true, ask?: reason } or { ok: false, reason }.
 * `ask` marks addresses that could carry data out (very long, many parameters, long opaque values): the router asks the user.
 * resolve: injectable DNS (every address a name resolves to must be public). allowLoopback is for the test fixture only.
 */
export async function checkUrl(raw, { allow = [], deny = [], resolve = lookup, allowLoopback = false } = {}) {
  let u;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'not a valid address' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, reason: 'only http and https addresses are opened' };
  if (u.username || u.password) return { ok: false, reason: 'addresses with a user name or password are not opened' };
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return { ok: false, reason: 'no host in the address' };
  if (hostMatches(host, deny)) return { ok: false, reason: 'this site is on the deny list' };
  if (allow.length && !hostMatches(host, allow)) return { ok: false, reason: 'this site is not on the allow list' };
  const loop = (a) => allowLoopback && /^(127\.|::1$)/.test(a);
  if (net.isIP(host)) { if (isPrivateAddress(host) && !loop(host)) return { ok: false, reason: 'private and local network addresses are blocked' }; } else {
    if (/(^|\.)localhost$|\.(local|internal)$/.test(undotted(host))) { if (!(allowLoopback && host === 'localhost')) return { ok: false, reason: 'local names are blocked' }; } else {
      let addrs;
      try { addrs = await resolve(host); } catch { return { ok: false, reason: 'the host name does not resolve' }; }
      if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address) && !loop(a.address))) return { ok: false, reason: 'the host name points at a private or local address' };
    }
  }
  const params = [...u.searchParams];
  const opaque = params.some(([, v]) => v.length > 120 || /^[A-Za-z0-9+/=_-]{60,}$/.test(v));
  if (raw.length > 300 || params.length > 8 || opaque || u.hash.length > 200) return { ok: true, ask: 'long or data-carrying address' };
  return { ok: true };
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const wordRe = (w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}`, 'iu');

// A click or Enter that would submit, pay, send, delete or confirm: by element type and by the words on it.
export function isSubmitLike({ tag, type, text, role, insideForm = false, patterns }) {
  const t = norm(tag);
  const ty = norm(type);
  if (ty === 'submit' || ty === 'image') return true;
  const label = norm(text);
  const buttonish = t === 'button' || t === 'summary' || /^(button|link|menuitem)$/.test(role ?? '') || (t === 'input' && ['button', 'reset'].includes(ty)) || t === 'a';
  if (!buttonish) return false;
  if (t === 'button' && !ty && insideForm) return true; // a bare <button> inside a form submits it
  return patterns.some((p) => wordRe(p).test(label));
}

// The same question for a click, on what it lands on (describe in server.js): the button or link the element sits in, or the element
// itself, whatever it is, by every word on it. A link that only downloads is left to the question about keeping the file.
// The answer to a cookie notice is no deed: it stands on every other site (press.consent: the button sits in one).
const COOKIES = /^\W*(accept|reject|decline|refuse|deny|allow|agree|ok|okay|got it|i agree|aceptar?|acepto|rechazar?|permitir|accepter|refuser|tout accepter|tout refuser|continuer sans accepter|only necessary|necessary only|solo necesarias)(\W+(all|to all|cookies?|optional|additional|non-essential|todo|todas|las|les|tous|tout|and|close|y|cerrar|continue))*\W*$/i;
export function clickCommits(press, patterns) {
  if (press.consent && !press.insideForm && press.says.length && press.says.every((t) => COOKIES.test(t))) return false;
  return press.says.some((text) => isSubmitLike({ ...press, text, patterns }) || (!press.download && looksLikeDeed(text))) || isSubmitLike({ ...press, text: '', patterns });
}

// "pass" counts as a word of its own, not as part of passenger, passport or compass
const PASSWORD = /pass(word|wd|code|phrase)|(?<![a-z])pass(?![a-z])|(user|login)pass(?![a-z])/i;
const SENSITIVE = /(pwd|cc-?(number|num|csc|exp|name)|card[-_ ]?(number|num|no|cvc|cvv)|cvc|cvv|csc|iban|account[-_ ]?number|routing|ssn|social[-_ ]?security|one[- ]time[- ]code|otp|pin\b)/i;
// Password and payment fields may never be typed into, whatever the page calls them.
export function isSensitiveField({ type, name, id, autocomplete, placeholder, ariaLabel }) {
  if (norm(type) === 'password') return true;
  if (/^(cc-|one-time-code|current-password|new-password)/i.test(autocomplete ?? '')) return true;
  return [name, id, autocomplete, placeholder, ariaLabel].some((v) => SENSITIVE.test(String(v ?? '')) || PASSWORD.test(String(v ?? '').replace(/([a-z\d])([A-Z])/g, '$1 $2')));
}

// ---- a tab the person lent (W-23): what is only looking around, and needs no question. Everything these functions do not say yes to asks.

/** The site of an address, as the window has it (window/src/link.rs): scheme, host and port, www. aside. */
export const site = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? `${u.protocol}//${u.host.replace(/^www\./, '')}` : null; } catch { return null; } };

// Words that do something, in English, Spanish, French, German, Italian and some Catalan; without accents, as whole words
const DEEDS = new Set(`delete remove erase clear unsubscribe subscribe buy purchase order checkout pay donate confirm approve accept agree allow authorize authorise decline reject cancel submit send post publish reply comment like
dislike upvote downvote vote follow unfollow block unblock mute report flag share save add join leave invite transfer withdraw deactivate disable enable reset revoke upload download install book reserve bid hide logout signout logoff signoff
activate verify redeem claim archive unarchive apply deny dismiss restore merge toggle rate export
eliminar elimina borrar borra quitar comprar compra pagar paga pago donar confirmar confirma aceptar acepto rechazar cancelar cancela enviar envia publicar publica responder comentar seguir votar vota suscribir suscribirse suscribete salir bloquear
denunciar compartir guardar anadir agregar unirse transferir descargar subir reservar pedir tramitar autorizar permitir desactivar activar verificar canjear reclamar archivar
supprimer effacer retirer acheter payer commander donner confirmer valider accepter refuser annuler envoyer publier repondre commenter suivre aimer voter abonner desabonner deconnexion deconnecter bloquer signaler partager enregistrer ajouter
rejoindre quitter transferer telecharger reserver autoriser activer verifier archiver
loschen entfernen kaufen bezahlen zahlen bestellen spenden bestatigen akzeptieren annehmen ablehnen abbrechen stornieren senden absenden veroffentlichen antworten kommentieren folgen entfolgen abonnieren abbestellen kundigen abmelden ausloggen
sperren blockieren melden teilen speichern hinzufugen beitreten verlassen uberweisen herunterladen hochladen buchen reservieren erlauben aktivieren verifizieren einlosen archivieren
eliminare cancellare cancella rimuovi acquista ordina dona conferma accetta rifiuta annulla invia pubblica rispondi commenta segui iscriviti disiscriviti abbonati esci disconnetti blocca segnala condividi salva aggiungi unisciti trasferisci scarica
carica prenota attiva verifica riscatta archivia esborra suprimeix desconnecta surt`.split(/\s+/));
const GLUED = /(log|sign)(out|off)|unsubscri|desuscri|desabonn|deconnex|checkout/, PHRASE = /\b(log|sign) (out|off)\b|\bde baja\b|\bcerrar? sesion\b/;
const NOUNS = new Set(['post', 'order', 'comment', 'report', 'reply', 'book']); // in an address with something after it these only name a thing: /post/12
const SHORT_TEXT = 6; // words: what a button says. In a longer text, a title, only the beginning counts
const wordsOf = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether a text reads like something that is done (buy, log out, delete) and not like a place to go. */
export function looksLikeDeed(text, { noun = false } = {}) {
  const w = wordsOf(text), few = w.length <= SHORT_TEXT ? w : w.slice(0, 2);
  return few.some((x) => (DEEDS.has(x) && !(noun && NOUNS.has(x))) || GLUED.test(x)) || PHRASE.test(few.join(' '));
}

const SEARCH_NAME = /^(q|query|search|s|k|search_query|search_?term|keywords?|_nkw|buscar|busqueda|recherche|suche|cerca)$/i;
const DOER = /(token|auth(?!or)|csrf|xsrf|nonce|signature|secret|ticket|otp)|^(sig|s?key|hash|code)$/i; // a link that carries one of these mostly does something
const CHOICE = /^_?(action|act|do|op|cmd|command|method|task|confirm)$/i;
const FILE = /\.(exe|msi|msix|appx|bat|cmd|ps1|vbs|js|jar|scr|lnk|reg|zip|7z|rar|gz|tgz|tar|dmg|pkg|apk|deb|rpm|iso|bin|torrent|docm?x?|xlsm?x?|pptm?x?|csv)$/i;
const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
/** Whether opening this address may do more than show a page. */
export function deedAddress(url) {
  const u = new URL(url), parts = u.pathname.split('/').filter(Boolean).map(dec);
  if (FILE.test(u.pathname) || parts.some((p, i) => looksLikeDeed(p, { noun: i < parts.length - 1 }))) return true;
  return [...u.searchParams].some(([k, v]) => DOER.test(k) || CHOICE.test(k) || looksLikeDeed(k) || /^\s*(https?:|(\w+:)?[\\/]{2})/i.test(v) || (!SEARCH_NAME.test(k) && looksLikeDeed(v)));
}

/** Words for a search box: short, one line, nothing that could be a key or a file. */
export const searchText = (t) => typeof t === 'string' && t.length <= 120 && !/[\r\n]/.test(t) && !/[A-Za-z0-9+/=_-]{40,}/.test(t);
// Some sites give strangers pages of their own under their name (sites.example/view/somebody), and such a page could have a search box that tells its
// maker what was looked for. So a search has to go to the site's own part, or to the part the person lent the tab on (began).
const ownPart = (path, began) => { const p = path.split('/').filter(Boolean); return p.length <= 1 || /^(search|find|results?|s|sch|w|buscar|busqueda|recherche|suche|cerca)$/i.test(p[0]) || (began.length > 1 && (path === began || path.startsWith(`${began.replace(/\/$/, '')}/`))); };
/** Whether an address written by the model is a search of the site and carries nothing else. */
export function searchAddress(url, began = '/') {
  const u = new URL(url), all = [...u.searchParams];
  return all.length > 0 && !u.hash && all.every(([k, v]) => SEARCH_NAME.test(k) && searchText(v)) && ownPart(u.pathname, began);
}
/**
 * Whether a field, or the button that sends its form, only looks something up. q: what the page says about it (searchOf in server.js), here: the site
 * the tab was lent on.
 */
export function plainSearch(q, { here, began = '/' }) {
  if (!q || site(q.frame) !== here || !['', 'text', 'search'].includes(q.type)) return false;
  const marked = q.type === 'search' || q.role === 'searchbox' || q.inSearch;
  if (!q.address) return marked && !q.form && ownPart(new URL(q.frame).pathname, began);
  return (marked || SEARCH_NAME.test(q.name) || /\b(search|find|buscar?|rechercher?|suchen?|cerca)\b/i.test(q.hint)) && site(q.address) === here && !deedAddress(q.address) && !looksLikeDeed(q.sends) && ownPart(new URL(q.address).pathname, began);
}

// Bot checks. A puzzle is always in the way. A box to tick is only in the way when the page is nothing but that box: many a login or contact form has
// one too, and can be read. Badges and hidden frames never count. An interstitial ("Just a moment...") mostly goes away by itself after some seconds.
const PUZZLE = /(recaptcha\/(api2|enterprise)\/bframe|hcaptcha.*frame=challenge|captcha-delivery|arkoselabs|funcaptcha)/i;
const BOX = /(recaptcha\/(api2|enterprise)\/anchor|hcaptcha.*frame=checkbox|challenges\.cloudflare)/i;
const CHECK_TEXT = /(verify you are (a )?human|are you a robot|i'?m not a robot|sure you'?re not a robot|prove your humanity|unusual traffic|complete the security check|press and hold)/i;
const INTERSTITIAL = /^(just a moment|un momento|one moment, please|attention required! \| cloudflare|checking your browser|ddos-guard)/i;
const SHORT = 1500; // characters: a page that is hardly more than the check itself
export const isCheckFrame = (url) => PUZZLE.test(url) || BOX.test(url);
/** frames: { url, width, height, visible }. challenged: the answer itself said it is a check. fields: whether there is something to fill in. -> null, 'passing' (give it a moment), 'solve' (a person has to) or 'box' (on the page, not in the way) */
export function botCheck({ frames = [], text = '', title = '', challenged = false, fields = false }) {
  const seen = frames.filter((f) => f.visible && f.width > 150 && f.height > 50 && !/[?&]size=invisible|frame=checkbox-invisible/.test(f.url));
  if (seen.some((f) => PUZZLE.test(f.url))) return 'solve';
  if (challenged || INTERSTITIAL.test(title.trim())) return 'passing';
  if (text.length < SHORT && CHECK_TEXT.test(text)) return 'solve';
  if (!seen.some((f) => BOX.test(f.url))) return null;
  return text.length < SHORT && !fields ? 'solve' : 'box';
}
