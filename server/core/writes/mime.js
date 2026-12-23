// A plain-text mail as bytes (headers encoded and folded by nodemailer, which also keeps line breaks out of them).
// about: the mail being answered, { messageId, references }, so mail programs keep both in one conversation.
export async function mime({ from, to, cc, bcc, subject, text }, { about = null, keepBcc = false } = {}) {
  const { default: MailComposer } = await import('nodemailer/lib/mail-composer');
  const node = new MailComposer({ from, to, cc, bcc, subject, text, ...(about?.messageId ? { inReplyTo: about.messageId, references: [about.references, about.messageId].filter(Boolean).join(' ') } : {}) }).compile();
  node.keepBcc = keepBcc;
  return node.build();
}
