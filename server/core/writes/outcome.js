// A change that got no answer (timed out, or the connection broke) may well have been made. Saying it failed gets it done twice.
// never connected: nothing was asked of anybody
const NEVER = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT/;
export const noAnswer = (e) => !NEVER.test(`${e?.cause?.code ?? ''} ${e?.message ?? ''}`) && noReply(e);
const noReply = (e) => e?.name === 'TimeoutError' || e?.name === 'AbortError' || (e?.name === 'TypeError' && e.cause !== undefined) || /^(ETIMEDOUT|ECONNRESET|ESOCKET|EPIPE)$/.test(e?.code ?? '');
// for .catch(): what = "the mail was sent", look = where to look before doing it again
export const unknownWhen = (what, look) => (e) => { throw noAnswer(e) ? new Error(`No answer came back, so it is not known whether ${what}. Do not do it again before looking ${look}.`) : e; };
