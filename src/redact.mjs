// Contact redaction for anything that could become public. Emails and phone
// numbers are removed; payment-card numbers are removed by the core's
// redactCards. The seller's own opted-in public X handle is the ONLY contact
// detail allowed in a public draft (see publicText).
import { redactCards } from '../vendor/siteless-core/index.mjs';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// "name at example dot com", "name [at] example [dot] com"
const EMAIL_SPELLED = /\b[A-Za-z0-9._%+-]+\s*(?:\[at\]|\(at\)|\sat\s)\s*[A-Za-z0-9-]+(?:\s*(?:\[dot\]|\(dot\)|\sdot\s|\.)\s*[A-Za-z0-9-]+)*\s*(?:\[dot\]|\(dot\)|\sdot\s)\s*[A-Za-z]{2,}\b/gi;
// +1 (555) 010-0199, 555-010-0199, 555.010.0199, +351 912 345 678. Needs separators or a leading +,
// so plain amounts like 1200000 or 1,200,000 are left alone.
const PHONE = /(?<![\w$€£.,])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])(?:\d{2,4}[\s.-]?){1,4}\d{2,4}(?![\w.]*\d)/g;
const PHONE_PLUS = /(?<![\w$€£])\+\d{8,15}(?!\d)/g;

const digits = (s) => s.replace(/\D/g, '').length;

export function redactContacts(text) {
  let emails = 0;
  let phones = 0;
  let out = String(text ?? '');
  out = out.replace(EMAIL, () => { emails++; return '[email removed]'; });
  out = out.replace(EMAIL_SPELLED, () => { emails++; return '[email removed]'; });
  const phone = (m) => {
    const d = digits(m);
    if (d < 9 || d > 15) return m;
    // dates like 2026-12-08 and amounts like 1,200,000 are not phones
    if (/^\d{4}-\d{2}-\d{2}$/.test(m.trim())) return m;
    phones++;
    return '[phone removed]';
  };
  out = out.replace(PHONE_PLUS, phone).replace(PHONE, phone);
  const c = redactCards(out);
  out = c.text;
  return { text: out, emails, phones, cards: c.count, changed: emails + phones + c.count > 0 };
}

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const HANDLE_RE = /(?<![\w@])@[A-Za-z0-9_]{1,30}/g;

/**
 * Text that may be shown publicly: contact details removed, links removed,
 * and every @handle removed except the seller's opted-in public handle.
 */
export function publicText(text, allowHandle = null) {
  const r = redactContacts(text);
  let out = r.text.replace(URL_RE, '');
  out = out.replace(HANDLE_RE, (h) => (allowHandle && h.slice(1).toLowerCase() === String(allowHandle).toLowerCase() ? h : ''));
  return out.replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
}
