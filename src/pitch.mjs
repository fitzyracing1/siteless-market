// Seller intake: the questions, a tolerant parser for "Key: value" pitches, and
// validation. Everything here is pure (no database), so it is easy to test.
import { clip } from '../vendor/siteless-core/index.mjs';

export const CATEGORIES = ['saas', 'ecommerce', 'content', 'app', 'newsletter', 'marketplace', 'agency', 'community', 'other'];
export const INCLUDED = ['code', 'domain', 'users', 'social_accounts', 'content', 'other'];

/** The intake script, in the order the bot asks. */
export const QUESTIONS = [
  { field: 'name', question: 'What is the company called? You can use an anonymous codename if you prefer.' },
  { field: 'description', question: 'In a sentence or two, what does it do?' },
  { field: 'category', question: `Which category fits best? (${CATEGORIES.join(', ')})` },
  { field: 'age_months', question: 'How old is it? (for example "18 months" or "3 years")' },
  { field: 'monthly_revenue', question: 'Roughly how much revenue does it make per month? (self-reported; for example $4,500)' },
  { field: 'monthly_profit', question: 'And roughly how much monthly profit? (self-reported)' },
  { field: 'asking_price', question: 'What is your asking price?' },
  { field: 'reason_for_selling', question: 'Why are you selling?' },
  { field: 'included', question: `What is included? Pick any of: code, domain, users, social accounts, content, other.` },
  { field: 'public_handle', question: 'Which X handle should interested buyers contact you on? It will be shown publicly in the post.' },
  { field: 'public_contact_ok', question: 'Do you agree to show that handle publicly so buyers can contact you directly? (yes/no)' },
];
export const REQUIRED = QUESTIONS.map((q) => q.field);
export const OPTIONAL = ['contact_preference'];

const CATEGORY_WORDS = [
  ['saas', /\b(saas|software|subscription|b2b)\b/], ['ecommerce', /\b(e-?commerce|shopify|store|shop|dropship\w*|amazon|fba)\b/],
  ['newsletter', /\b(newsletter|substack|email list)\b/], ['content', /\b(content|blog|media|website|site|youtube|podcast|seo)\b/],
  ['app', /\b(app|mobile|ios|android|extension|plugin|game)\b/], ['marketplace', /\b(marketplace|directory|listing)\b/],
  ['agency', /\b(agency|service|services|consult\w*|freelance)\b/], ['community', /\b(community|discord|forum|membership)\b/],
];

export function parseCategory(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (CATEGORIES.includes(s)) return s;
  for (const [cat, re] of CATEGORY_WORDS) if (re.test(s)) return cat;
  return null;
}

/** "$4.5k", "12,000", "1.2m", "about 4,500 a month" -> number of major units, or null. */
export function parseMoney(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const m = /(-)?\s*[$€£]?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(k|m|thousand|million)?\b/i.exec(String(raw ?? ''));
  if (!m) return null;
  let n = Number(m[2].replace(/,/g, ''));
  const u = (m[3] || '').toLowerCase();
  if (u === 'k' || u === 'thousand') n *= 1e3;
  if (u === 'm' || u === 'million') n *= 1e6;
  return m[1] ? -n : n;
}

/** "18 months", "3 years", "1.5 yrs", bare number = months -> whole months, or null. */
export function parseAgeMonths(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
  const m = /(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mos?|m)?\b/i.exec(String(raw ?? ''));
  if (!m) return null;
  const n = Number(m[1]);
  return /^y/i.test(m[2] || '') ? Math.round(n * 12) : Math.round(n);
}

export function parseIncluded(raw) {
  const items = Array.isArray(raw) ? raw : String(raw ?? '').split(/[,;/&]|\band\b|\n/);
  const out = new Set();
  for (const it of items) {
    const s = String(it).toLowerCase().trim().replace(/\s+/g, '_');
    if (!s || s === 'nothing' || s === 'none') continue;
    if (INCLUDED.includes(s)) out.add(s);
    else if (/code|source|repo/.test(s)) out.add('code');
    else if (/domain|url/.test(s)) out.add('domain');
    else if (/user|customer|subscriber|client|audience/.test(s)) out.add('users');
    else if (/social|twitter|instagram|tiktok|account|followers/.test(s)) out.add('social_accounts');
    else if (/content|articles|posts|videos/.test(s)) out.add('content');
    else out.add('other');
  }
  return [...out];
}

/** "@jane", "jane", "https://x.com/jane" -> "jane" (a valid X handle) or null. */
export function parseHandle(raw) {
  let s = String(raw ?? '').trim();
  const u = /(?:x|twitter)\.com\/@?([A-Za-z0-9_]{1,15})/i.exec(s);
  if (u) s = u[1];
  const m = /^@?([A-Za-z0-9_]{1,15})$/.exec(s.replace(/[.,;]+$/, ''));
  return m ? m[1] : null;
}

export function parseYesNo(raw) {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim().toLowerCase();
  if (/^(y|yes|yep|yeah|ok|okay|sure|true|1|agreed?|i agree)\b/.test(s)) return true;
  if (/^(n|no|nope|false|0|don'?t)\b/.test(s)) return false;
  return null;
}

const KEYS = {
  name: ['name', 'company', 'company name', 'codename', 'project', 'business', 'business name'],
  description: ['what it does', 'what', 'description', 'about', 'pitch', 'summary', 'does'],
  category: ['category', 'type', 'industry'],
  age_months: ['age', 'founded', 'how old', 'age of business', 'company age'],
  monthly_revenue: ['revenue', 'monthly revenue', 'mrr', 'revenue mo', 'revenue per month', 'sales'],
  monthly_profit: ['profit', 'monthly profit', 'net', 'earnings', 'profit mo', 'profit per month'],
  asking_price: ['price', 'asking', 'asking price', 'ask'],
  reason_for_selling: ['reason', 'why selling', 'reason for selling', 'why', 'why i am selling', 'why im selling'],
  included: ['included', 'includes', 'whats included', 'what is included', 'inclusions', 'comes with'],
  public_handle: ['handle', 'contact', 'x handle', 'public handle', 'twitter', 'contact handle', 'x'],
  public_contact_ok: ['public ok', 'consent', 'ok to show handle', 'share handle', 'handle public', 'public contact ok'],
  contact_preference: ['contact preference', 'preference', 'how to contact', 'contact me'],
};
const KEY_LOOKUP = new Map(Object.entries(KEYS).flatMap(([f, ks]) => ks.map((k) => [k, f])));
const norm = (k) => k.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Read a pitch written as "Key: value" lines (one per line) into raw field
 * values. Anything it cannot place is returned in `unplaced`. Values are
 * strings here; coerceFields() turns them into typed values.
 */
export function parsePitchText(text) {
  const fields = {};
  const unplaced = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*[-*•]?\s*([^:=]{1,40})\s*[:=]\s*(.+?)\s*$/.exec(line);
    if (!m) { if (line.trim()) unplaced.push(clip(line, 80)); continue; }
    const f = KEY_LOOKUP.get(norm(m[1]));
    if (!f) { unplaced.push(clip(line, 80)); continue; }
    if (fields[f] === undefined) fields[f] = m[2];
  }
  return { fields, unplaced };
}

/** Turn raw values (strings from a DM, or typed values from a tool call) into typed fields; bad values are reported, not thrown. */
export function coerceFields(raw) {
  const f = {};
  const problems = [];
  const put = (k, v, bad) => { if (v === null || v === undefined || Number.isNaN(v)) problems.push(bad); else f[k] = v; };
  const has = (k) => raw[k] !== undefined && raw[k] !== null && raw[k] !== '';
  if (has('name')) f.name = clip(String(raw.name), 60);
  if (has('description')) f.description = clip(String(raw.description), 600);
  if (has('category')) put('category', parseCategory(raw.category), `category "${raw.category}" is not one of ${CATEGORIES.join(', ')}`);
  if (has('age_months')) put('age_months', parseAgeMonths(raw.age_months), `could not read the age "${raw.age_months}"`);
  if (has('monthly_revenue')) put('monthly_revenue', parseMoney(raw.monthly_revenue), `could not read the revenue "${raw.monthly_revenue}"`);
  if (has('monthly_profit')) put('monthly_profit', parseMoney(raw.monthly_profit), `could not read the profit "${raw.monthly_profit}"`);
  if (has('asking_price')) put('asking_price', parseMoney(raw.asking_price), `could not read the price "${raw.asking_price}"`);
  if (has('reason_for_selling')) f.reason_for_selling = clip(String(raw.reason_for_selling), 300);
  if (has('included')) f.included = parseIncluded(raw.included);
  if (has('public_handle')) put('public_handle', parseHandle(raw.public_handle), `"${raw.public_handle}" is not a valid X handle (1-15 letters, digits or _)`);
  if (has('public_contact_ok')) put('public_contact_ok', parseYesNo(raw.public_contact_ok), 'answer yes or no to showing the handle publicly');
  if (has('contact_preference')) f.contact_preference = clip(String(raw.contact_preference), 200);
  return { fields: f, problems };
}

export function missingFields(f) {
  return REQUIRED.filter((k) => f[k] === undefined);
}

export function nextQuestion(f) {
  const q = QUESTIONS.find((x) => f[x.field] === undefined);
  return q ? { field: q.field, question: q.question } : null;
}

/** Range checks on typed fields; throws one readable error. */
export function validateFields(f) {
  const errs = [];
  const miss = missingFields(f);
  if (miss.length) errs.push(`missing: ${miss.join(', ')}`);
  if (f.name !== undefined && f.name.length < 2) errs.push('name is too short');
  if (f.description !== undefined && f.description.length < 10) errs.push('description needs at least 10 characters');
  if (f.age_months !== undefined && (f.age_months < 0 || f.age_months > 1200)) errs.push('age must be between 0 and 1200 months');
  for (const k of ['monthly_revenue', 'asking_price']) if (f[k] !== undefined && (f[k] < 0 || f[k] > 1e10)) errs.push(`${k} must be between 0 and 10,000,000,000`);
  if (f.asking_price !== undefined && f.asking_price <= 0) errs.push('asking_price must be more than 0');
  if (f.monthly_profit !== undefined && (f.monthly_profit < -1e10 || f.monthly_profit > 1e10)) errs.push('monthly_profit is out of range');
  if (f.public_contact_ok === false) errs.push('the seller did not agree to show a public contact handle; a pitch cannot be listed without one');
  if (errs.length) throw new Error(errs.join('; '));
}
