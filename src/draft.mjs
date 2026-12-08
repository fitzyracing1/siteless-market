// Builds the public X post and the seller DMs. Public text is built only from
// sanitized fields (no links, no emails or phones, no handles except the
// seller's opted-in public handle) and is always fitted to 280 weighted
// characters (each URL counts 23, same as X).
import { xLength, X_MAX, clip } from '../vendor/siteless-core/index.mjs';
import { publicText } from './redact.mjs';

export const DISCLAIMER = 'This is a free listing board, not a broker. Every listing is self-reported and unverified. It gives no legal or financial advice. It does not handle payments, escrow, fees or commissions, and it does not introduce buyers and sellers: buyers contact the seller directly, at their own risk and after their own checks.';
export const SHORT_DISCLAIMER = 'Unverified, self-reported. Free board, not a broker.';

const LABEL = { saas: 'SaaS', ecommerce: 'Ecommerce', content: 'Content site', app: 'App', newsletter: 'Newsletter', marketplace: 'Marketplace', agency: 'Agency', community: 'Community', other: 'Business' };

export function fmtMoney(cents, cur = 'USD', { compact = false } = {}) {
  const n = cents / 100;
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  let body;
  if (compact && a >= 1e6) body = `${+(a / 1e6).toFixed(2)}M`;
  else if (compact && a >= 1e4) body = `${+(a / 1e3).toFixed(1)}k`;
  else body = a.toLocaleString('en-US', { maximumFractionDigits: a % 1 ? 2 : 0 });
  return cur === 'USD' ? `${sign}$${body}` : `${sign}${body} ${cur}`;
}

export function fmtAge(months) {
  if (months < 24) return `${months}mo old`;
  const y = months / 12;
  return `${Number.isInteger(y) ? y : y.toFixed(1)}y old`;
}

/** The public announcement for an approved listing. Throws if it cannot be made to fit. */
export function buildAnnouncement(l, { boardUrl = null } = {}) {
  const handle = l.public_handle;
  const example = l.is_example ? 'EXAMPLE DATA: ' : '';
  const cur = l.currency || 'USD';
  const mk = (name, desc) => {
    const lines = [
      `${example}For sale: ${name}${desc ? ' - ' + desc : ''}`,
      `${LABEL[l.category] || 'Business'}, ${fmtAge(l.age_months)}. ${fmtMoney(l.revenue_cents, cur, { compact: true })}/mo rev, ${fmtMoney(l.profit_cents, cur, { compact: true })}/mo profit. Ask ${fmtMoney(l.price_cents, cur, { compact: true })}.`,
      `Contact @${handle} directly. ${SHORT_DISCLAIMER}${boardUrl ? ' ' + boardUrl : ''}`,
    ];
    return lines.join('\n');
  };
  const name = clip(publicText(l.name, handle), 40) || 'Small company';
  const desc = publicText(l.description, handle);
  for (let n = Math.min(desc.length, 120); n >= 0; n -= 4) {
    const text = mk(name, n > 0 ? clip(desc, n) : '');
    if (xLength(text) <= X_MAX) return text;
  }
  const text = mk(clip(name, 20), '');
  if (xLength(text) <= X_MAX) return text;
  throw new Error('could not fit the announcement in 280 characters; shorten the name or the board link');
}

export function sellerDm(kind, l, note = '') {
  const id = `#${l.id}`;
  const handle = `@${l.public_handle}`;
  switch (kind) {
    case 'approved':
      return `Thanks! Your pitch "${clip(l.name, 40)}" (${id}) was approved. A public post is queued for the owner's final OK. When it goes out, buyers will contact you directly at ${handle}. ${DISCLAIMER} Never pay anyone an upfront fee and never share a seed phrase or private key.`;
    case 'rejected':
      return `Thanks for the pitch "${clip(l.name, 40)}" (${id}). It wasn't approved${note ? ': ' + clip(note, 200) : ''}. You're welcome to send an updated pitch. ${SHORT_DISCLAIMER}`;
    case 'sold':
      return `Congrats! Your listing "${clip(l.name, 40)}" (${id}) is marked sold and won't be promoted any more.`;
    default:
      throw new Error(`unknown DM kind ${kind}`);
  }
}
