'use strict';

// Admins never see a full email address: "marywanjiku254@gmail.com" shows as
// "ma***@gmail.com". Masked on the server, so the full address never reaches
// the admin page; replies and searches still use the real one server-side.

const EMAIL = /[\w.%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const maskLocal = (local) => `${local.slice(0, local.length > 2 ? 2 : 1)}***`;

/** "marywanjiku254@gmail.com" → "ma***@gmail.com"; "jo@yahoo.com" → "j***@yahoo.com". */
function maskEmail(email) {
  if (!email) return email;
  const text = String(email);
  const at = text.lastIndexOf('@');
  return at < 1 ? text : `${maskLocal(text.slice(0, at))}${text.slice(at)}`;
}

/** The text with every email address in it masked. */
const maskEmailsIn = (text) => (text == null ? text : String(text).replace(EMAIL, maskEmail));

/** Every string inside a JSON value (activity metadata) with its emails masked. */
const maskEmailsDeep = (value) => (value == null ? value : JSON.parse(maskEmailsIn(JSON.stringify(value))));

/**
 * A ticket's text masker. A ticket emailed without a sender name is named
 * after the address ("marywanjiku254"), so that word is masked too.
 */
function ticketMasker({ email, name }) {
  const local = String(email || '').split('@')[0];
  const nameless = Boolean(local) && String(name || '').toLowerCase() === local.toLowerCase();
  const word = nameless ? new RegExp(`(?<![\\w.+-])${escapeRegex(local)}(?![\\w+-])`, 'gi') : null;
  const mask = (text) => (text == null || !word ? maskEmailsIn(text) : maskEmailsIn(text).replace(word, maskLocal(local)));
  return { nameless, mask };
}

/** A ticket as admins see it. */
function maskTicket(ticket) {
  const { nameless, mask } = ticketMasker(ticket);
  return { ...ticket, email: maskEmail(ticket.email), name: nameless ? maskEmail(ticket.email) : mask(ticket.name), subject: mask(ticket.subject), message: mask(ticket.message), nameless };
}

/** A ticket's reply as admins see it. */
function maskReply(reply, ticket) {
  const { mask } = ticketMasker(ticket);
  return { ...reply, message: mask(reply.message), subject: mask(reply.subject), sender: maskEmailsIn(reply.sender), recipient: maskEmailsIn(reply.recipient), provider_error: maskEmailsIn(reply.provider_error) };
}

module.exports = { maskEmail, maskEmailsIn, maskEmailsDeep, maskTicket, maskReply };
