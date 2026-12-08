// Scam and red-flag heuristics for a pitch. These are heuristics only: they
// flag a listing for the owner's review, they never prove or disprove anything.
//
// Levels:
//   block   cannot be approved until the text is edited so the flag is gone
//   review  can be approved only after the owner acknowledges the flag
//   info    recorded for the owner, does not gate approval
export const LEVELS = ['none', 'info', 'review', 'block'];

const PAYMENT_HOSTS = ['paypal.me', 'paypal.com', 'cash.app', 'venmo.com', 'wise.com', 'payoneer.com', 'buy.stripe.com', 'checkout.stripe.com', 'donate.stripe.com', 'westernunion.com', 'moneygram.com', 'remitly.com', 'zellepay.com', 'bitpay.com', 'coinbase.com', 'binance.com'];
const SHORTENERS = ['bit.ly', 'tinyurl.com', 'cutt.ly', 't.co', 'rb.gy', 'is.gd', 'goo.gl', 'shorturl.at', 'ow.ly'];

const RULES = [
  { code: 'seed_phrase_or_key', level: 'block', why: 'asks for or mentions a seed phrase, private key or wallet password',
    re: /\b(?:seed|recovery|secret)[\s-]*(?:phrase|words)\b|\bmnemonic\b|\bprivate[\s-]*keys?\b|\bwallet[\s-]*(?:password|passphrase)\b|\b(?:12|24)[\s-]*words?\b/i },
  { code: 'crypto_payment', level: 'block', why: 'asks for crypto payment or shows a wallet address',
    re: /\b(?:send|pay|paid|payment|transfer|deposit)\b[^.\n]{0,40}\b(?:bitcoin|btc|ethereum|eth|usdt|usdc|tether|crypto(?:currency)?|solana|xrp|doge(?:coin)?)\b|\b(?:bitcoin|btc|usdt|usdc|crypto)[\s-]*(?:only|payment|wallet|address)\b|\b0x[a-fA-F0-9]{40}\b|\bbc1[a-z0-9]{25,60}\b/i },
  { code: 'upfront_fee', level: 'block', why: 'asks for an upfront fee, deposit or payment before anything happens',
    re: /\b(?:up[\s-]?front|advance|deposit|processing|verification|unlock|registration|listing|escrow|admin(?:istration)?)[\s-]*(?:fee|payment|charge)s?\b|\bpay\s+(?:me\s+)?(?:first|before|in\s+advance)\b|\b(?:send|wire)\s+(?:me\s+)?(?:a\s+)?(?:deposit|fee|money|funds)\b|\bfee\s+(?:before|to\s+(?:unlock|release|view|access))\b/i },
  { code: 'offplatform_payment_link', level: 'block', why: 'contains an off-platform payment link or payment-app address',
    test: (t) => urls(t).some((h) => PAYMENT_HOSTS.some((p) => h === p || h.endsWith('.' + p))) },
  { code: 'payment_app_mention', level: 'review', why: 'mentions a payment app, wire, gift cards or similar',
    re: /\b(?:western\s+union|moneygram|gift[\s-]?cards?|zelle|cash\s?app|venmo|wire\s+transfer|bank\s+transfer)\b/i },
  { code: 'shortened_link', level: 'review', why: 'contains a shortened link that hides its destination',
    test: (t) => urls(t).some((h) => SHORTENERS.includes(h)) },
  { code: 'offplatform_contact', level: 'review', why: 'pushes the conversation to a private chat app',
    re: /\b(?:whats?app|telegram|signal|wechat)\b|\bt\.me\//i },
  { code: 'guarantee_language', level: 'review', why: 'uses guarantee or risk-free language',
    re: /\b(?:guaranteed?|risk[\s-]?free|no[\s-]risk)\b|\bget\s+rich\b|\b\d{2,}x\s*(?:return|roi)\b/i },
  { code: 'urgency_pressure', level: 'review', why: 'uses pressure or secrecy language',
    re: /\b(?:act\s+(?:now|fast)|only\s+today|first\s+come|limited\s+time|must\s+sell\s+(?:today|now)|hurry|don'?t\s+tell|keep\s+(?:this|it)\s+secret)\b/i },
];

function urls(text) {
  const out = [];
  for (const m of String(text).matchAll(/\b(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/?#:]\S*)?/gi)) out.push(m[1].toLowerCase().replace(/^www\./, ''));
  return out;
}

const MAX_MONTHLY_REVENUE = 5_000_000_00; // cents: 5M a month is not a "small company"

/**
 * l: { name, description, reason_for_selling, contact_preference, included, revenue_cents, profit_cents,
 *      price_cents, age_months, public_handle, seller_handle, redactions? }
 * Returns { flags: [{code, level, why}], level }.
 */
export function evaluateFlags(l) {
  const text = [l.name, l.description, l.reason_for_selling, l.contact_preference, ...(l.included || [])].filter(Boolean).join('\n');
  const flags = [];
  for (const r of RULES) {
    const hit = r.test ? r.test(text) : r.re.test(text);
    if (hit) flags.push({ code: r.code, level: r.level, why: r.why });
  }
  const add = (code, level, why) => flags.push({ code, level, why });
  if (l.profit_cents > l.revenue_cents) add('impossible_revenue', 'review', 'monthly profit is higher than monthly revenue');
  else if (l.revenue_cents > MAX_MONTHLY_REVENUE) add('impossible_revenue', 'review', 'monthly revenue over 5,000,000 is not a small company');
  else if (l.age_months < 3 && l.revenue_cents > 50_000_00) add('impossible_revenue', 'review', 'over 50,000 a month in revenue within 3 months of starting is implausible');
  if (l.profit_cents > 0 && l.price_cents < l.profit_cents) add('too_good_to_be_true', 'review', 'asking price is lower than one month of claimed profit');
  if (l.public_handle && l.seller_handle && l.public_handle.toLowerCase() !== l.seller_handle.toLowerCase()) add('handle_mismatch', 'review', 'public contact handle is not the account that sent the pitch (possible impersonation)');
  if (l.redactions > 0) add('contact_info_removed', 'info', 'emails or phone numbers in the pitch were removed');
  const level = flags.reduce((m, f) => (LEVELS.indexOf(f.level) > LEVELS.indexOf(m) ? f.level : m), 'none');
  return { flags, level };
}
