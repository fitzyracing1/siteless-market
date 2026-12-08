// market: a free seller-pitch board with no website. Founders pitch a small
// company by DM or mention; the bot walks them through intake and saves it as
// "pending"; the owner reviews, approves, rejects, edits or marks it sold; an
// approved pitch becomes a public X post DRAFT in the approval queue that
// names the seller's own public contact handle. Buyers contact the seller
// directly. This service has no buyer side: it does not track inquiries or
// offers, forward messages, or introduce or match anyone. It never handles
// money (no payments, escrow, fees or commissions) and gives no advice.
import { logAction, plain, plainAll, getSetting, setSetting, str, num, bool, arr, enumOf, obj, queueDraft, owner, clip, normHandle, getInbox, routeInbox, untrusted } from '../vendor/siteless-core/index.mjs';
import { CATEGORIES, INCLUDED, parsePitchText, coerceFields, missingFields, nextQuestion, validateFields, QUESTIONS } from './pitch.mjs';
import { redactContacts } from './redact.mjs';
import { evaluateFlags, LEVELS } from './flags.mjs';
import { EXAMPLES } from './examples.mjs';
import { buildAnnouncement, sellerDm, fmtMoney, DISCLAIMER } from './draft.mjs';

export const STATES = ['pending', 'approved', 'rejected', 'sold', 'withdrawn'];
export const NEXT = {
  pending: ['approved', 'rejected', 'withdrawn'],
  approved: ['sold', 'withdrawn'],
  rejected: [],
  sold: [],
  withdrawn: [],
};

const schema = `
CREATE TABLE IF NOT EXISTS market_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, seller_handle TEXT NOT NULL, public_handle TEXT NOT NULL,
  name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, age_months INTEGER NOT NULL,
  revenue_cents INTEGER NOT NULL, profit_cents INTEGER NOT NULL, price_cents INTEGER NOT NULL, currency TEXT NOT NULL,
  reason_for_selling TEXT NOT NULL, included TEXT NOT NULL, contact_preference TEXT,
  status TEXT NOT NULL, flags TEXT NOT NULL, flag_level TEXT NOT NULL, redactions INTEGER NOT NULL DEFAULT 0,
  inbox_id INTEGER, is_example INTEGER NOT NULL DEFAULT 0, announce_queue_id INTEGER, announced_at INTEGER,
  decided_by TEXT, decision_note TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS market_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NOT NULL REFERENCES market_listings(id),
  at INTEGER NOT NULL, status TEXT NOT NULL, note TEXT
);
`;

const currency = (ctx) => getSetting(ctx.db, 'market_currency', 'USD');
const boardName = (ctx) => getSetting(ctx.db, 'market_name', 'the listing board');
const boardUrl = (ctx) => getSetting(ctx.db, 'market_url', null);

export function checkBoardUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error(`not a valid URL: ${raw}`); }
  if (u.protocol !== 'https:') throw new Error('the board link must be https');
  if (u.username || u.password) throw new Error('the board link must not contain credentials');
  return u.toString();
}

function view(row) {
  const l = plain(row);
  l.included = JSON.parse(l.included);
  l.flags = JSON.parse(l.flags);
  l.is_example = Boolean(l.is_example);
  l.revenue = fmtMoney(l.revenue_cents, l.currency);
  l.profit = fmtMoney(l.profit_cents, l.currency);
  l.price = fmtMoney(l.price_cents, l.currency);
  l.flagged = l.flag_level === 'review' || l.flag_level === 'block';
  l.self_reported = true;
  l.verified = false;
  return l;
}
function listing(ctx, id) {
  const r = ctx.db.prepare('SELECT * FROM market_listings WHERE id = ?').get(id);
  if (!r) throw new Error(`no listing #${id}`);
  return view(r);
}
function events(ctx, id) {
  return plainAll(ctx.db.prepare('SELECT at, status, note FROM market_events WHERE listing_id = ? ORDER BY id').all(id));
}
function event(ctx, id, status, note = null) {
  ctx.db.prepare('INSERT INTO market_events (listing_id, at, status, note) VALUES (?, ?, ?, ?)').run(id, ctx.now(), status, note);
}

/** Pull any fields the seller supplied (a pitch text, a relayed message, and/or typed arguments). */
function gather(ctx, a) {
  const raw = {};
  let unplaced = [];
  let seller = a.seller ? normHandle(a.seller) : null;
  let inboxId = a.inbox_id ?? null;
  if (a.inbox_id !== undefined) {
    const m = getInbox(ctx, a.inbox_id);
    Object.assign(raw, parsePitchText(m.text).fields);
    unplaced = parsePitchText(m.text).unplaced;
    seller = seller || m.from_handle;
  }
  if (a.text) {
    const p = parsePitchText(a.text);
    Object.assign(raw, p.fields);
    unplaced = unplaced.concat(p.unplaced);
  }
  for (const k of ['name', 'description', 'category', 'age_months', 'monthly_revenue', 'monthly_profit', 'asking_price', 'reason_for_selling', 'included', 'public_handle', 'public_contact_ok', 'contact_preference']) {
    if (a[k] !== undefined) raw[k] = a[k];
  }
  const { fields, problems } = coerceFields(raw);
  return { fields, problems, unplaced, seller, inboxId };
}

function toRow(f, { seller, currency: cur, inboxId, isExample }) {
  // Emails and phone numbers never reach the database: they are removed from every text field here.
  let redactions = 0;
  const clean = (t) => { const r = redactContacts(t); redactions += r.emails + r.phones + r.cards; return r.text; };
  return {
    seller_handle: seller, public_handle: f.public_handle,
    name: clean(f.name), description: clean(f.description), reason_for_selling: clean(f.reason_for_selling),
    contact_preference: f.contact_preference ? clean(f.contact_preference) : null,
    category: f.category, age_months: f.age_months,
    revenue_cents: Math.round(f.monthly_revenue * 100), profit_cents: Math.round(f.monthly_profit * 100), price_cents: Math.round(f.asking_price * 100),
    currency: cur, included: f.included, redactions, inbox_id: inboxId, is_example: isExample ? 1 : 0,
  };
}
function flagsFor(r) {
  return evaluateFlags({ ...r, included: r.included });
}

function insertListing(ctx, row, actor) {
  const { flags, level } = flagsFor(row);
  const dupe = ctx.db.prepare("SELECT id FROM market_listings WHERE seller_handle = ? AND lower(name) = lower(?) AND status IN ('pending','approved')").get(row.seller_handle, row.name);
  if (dupe) throw new Error(`${row.seller_handle} already has a pending or approved listing called "${row.name}" (#${dupe.id}); edit it instead`);
  const now = ctx.now();
  const r = ctx.db.prepare(`INSERT INTO market_listings (seller_handle, public_handle, name, description, category, age_months, revenue_cents, profit_cents, price_cents, currency,
      reason_for_selling, included, contact_preference, status, flags, flag_level, redactions, inbox_id, is_example, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`)
    .run(row.seller_handle, row.public_handle, row.name, row.description, row.category, row.age_months, row.revenue_cents, row.profit_cents, row.price_cents, row.currency,
      row.reason_for_selling, JSON.stringify(row.included), row.contact_preference, JSON.stringify(flags), level, row.redactions, row.inbox_id, row.is_example, now, now);
  const id = Number(r.lastInsertRowid);
  event(ctx, id, 'pending', flags.length ? `flags: ${flags.map((f) => f.code).join(', ')}` : null);
  logAction(ctx.db, actor, 'market_submit', { id, seller: row.seller_handle, flag_level: level, flags: flags.map((f) => f.code), example: Boolean(row.is_example) }, now);
  return id;
}

function transition(ctx, id, to, { by, note, ack } = {}) {
  const l = listing(ctx, id);
  if (!NEXT[l.status].includes(to)) throw new Error(`listing #${id} is ${l.status}; it can move to ${NEXT[l.status].join(', ') || 'nothing (final)'}`);
  ctx.db.prepare('UPDATE market_listings SET status = ?, decided_by = ?, decision_note = ?, updated_at = ? WHERE id = ?').run(to, by, note ?? null, ctx.now(), id);
  event(ctx, id, to, note ?? null);
  logAction(ctx.db, by, `market_${to}`, { id, acknowledged_flags: ack || undefined }, ctx.now());
  return listing(ctx, id);
}

function announce(ctx, l) {
  const text = buildAnnouncement(l, { boardUrl: boardUrl(ctx) });
  return queueDraft(ctx, { service: 'market', kind: 'post', text, ref: `listing:${l.id}` }, owner(ctx));
}
function dm(ctx, l, kind, note) {
  return queueDraft(ctx, { service: 'market', kind: 'dm', to: l.seller_handle, text: sellerDm(kind, l, note), ref: `listing:${l.id}` }, owner(ctx));
}

function withinTx(ctx, fn) {
  ctx.db.exec('BEGIN');
  try { const r = fn(); ctx.db.exec('COMMIT'); return r; } catch (e) { ctx.db.exec('ROLLBACK'); throw e; }
}

const FIELD_PROPS = {
  name: str('company name or an anonymous codename'),
  description: str('what it does, one or two sentences'),
  category: str(`category, one of: ${CATEGORIES.join(', ')}`),
  age_months: num('age in months'),
  monthly_revenue: num('self-reported monthly revenue in major units, e.g. 4500'),
  monthly_profit: num('self-reported monthly profit in major units'),
  asking_price: num('asking price in major units'),
  reason_for_selling: str('why they are selling'),
  included: arr({ type: 'string', enum: INCLUDED }, `what is included: ${INCLUDED.join(', ')}`),
  public_handle: str('the seller\'s own X handle to show publicly for buyers to contact'),
  public_contact_ok: bool('true only if the seller agreed to show that handle publicly'),
  contact_preference: str('optional note on how they like to be contacted (no email or phone: those are removed)'),
};

const commands = [
  {
    name: 'market_configure',
    description: 'Set the board name, currency, and an optional https link (for example a page explaining the board) to include in public posts. No payment settings exist.',
    inputSchema: obj({ name: str('board name'), currency: str('ISO currency code, e.g. USD'), board_url: str('optional https link added to public posts (counts as 23 characters)') }),
    run(ctx, a) {
      if (a.name) setSetting(ctx.db, 'market_name', clip(a.name, 60));
      if (a.currency) { if (!/^[A-Z]{3}$/.test(a.currency)) throw new Error('currency must be a 3-letter code like USD'); setSetting(ctx.db, 'market_currency', a.currency); }
      if (a.board_url) setSetting(ctx.db, 'market_url', checkBoardUrl(a.board_url));
      logAction(ctx.db, owner(ctx), 'market_configure', { name: a.name, currency: a.currency, board_url: Boolean(a.board_url) }, ctx.now());
      return { name: boardName(ctx), currency: currency(ctx), board_url: boardUrl(ctx), disclaimer: DISCLAIMER };
    },
  },
  {
    name: 'market_disclaimer',
    description: 'The board disclaimer: free listing board, not a broker, self-reported and unverified, no legal or financial advice, no payments, no introductions.',
    inputSchema: obj({}),
    run() { return { disclaimer: DISCLAIMER }; },
  },
  {
    name: 'market_intake_next',
    description: 'Seller intake helper (creates nothing). Give it what the seller has said so far (a relayed message via inbox_id, pasted "Key: value" text, and/or typed fields) and it returns the parsed fields, what is still missing, the next question to ask, and a preview of red flags. Ask one question at a time and queue the question as a DM draft with market_reply_seller.',
    inputSchema: obj({ inbox_id: num('relayed inbox message to read the pitch from'), text: str('pitch text, one "Key: value" per line'), seller: str('sender handle'), ...FIELD_PROPS }),
    run(ctx, a) {
      const g = gather(ctx, a);
      const miss = missingFields(g.fields);
      const out = {
        fields: g.fields, missing: miss, complete: miss.length === 0 && g.problems.length === 0,
        next_question: nextQuestion(g.fields), problems: g.problems, unplaced_lines: g.unplaced,
        questions: QUESTIONS.map((q) => q.field),
        disclaimer: 'Tell the seller up front: this is a free listing board, not a broker; listings are self-reported and unverified; buyers contact the seller directly; never pay fees or share seed phrases.',
      };
      if (out.complete) {
        const row = toRow(g.fields, { seller: g.seller || 'unknown', currency: currency(ctx), inboxId: g.inboxId });
        out.preview_flags = flagsFor(row);
      }
      if (g.inboxId) out.source = untrusted(getInbox(ctx, g.inboxId).text);
      return out;
    },
  },
  {
    name: 'market_submit_listing',
    description: 'Save a seller\'s completed pitch as a "pending" listing for the owner to review. Needs every intake answer, including the seller\'s agreement to show their handle publicly. Emails and phone numbers are removed before saving; red flags are recorded.',
    inputSchema: obj({ inbox_id: num('relayed inbox message the pitch came from (also gives the sender handle)'), text: str('pitch text, one "Key: value" per line'), seller: str('the account that sent the pitch'), ...FIELD_PROPS }),
    run(ctx, a) {
      const g = gather(ctx, a);
      if (!g.seller) throw new Error('seller is required (or pass inbox_id so the sender is known)');
      if (g.problems.length) throw new Error(g.problems.join('; '));
      validateFields(g.fields);
      const row = toRow(g.fields, { seller: g.seller, currency: currency(ctx), inboxId: g.inboxId });
      const id = withinTx(ctx, () => insertListing(ctx, row, owner(ctx)));
      if (g.inboxId) routeInbox(ctx, g.inboxId, 'market', `listing:${id}`, owner(ctx));
      const l = listing(ctx, id);
      return { listing: l, next: l.flag_level === 'block' ? 'Blocking red flags: it cannot be approved until it is edited or rejected.' : 'Pending the owner\'s review (market_review_queue).' };
    },
  },
  {
    name: 'market_review_queue',
    description: 'Listings waiting for the owner, pending first, flagged ones marked. Use this to decide what to approve, reject or edit.',
    inputSchema: obj({ flagged_only: bool('only listings with review or block flags') }),
    run(ctx, a) {
      const rows = plainAll(ctx.db.prepare("SELECT * FROM market_listings WHERE status = 'pending' ORDER BY id").all()).map((r) => view(r));
      return rows.filter((l) => !a.flagged_only || l.flagged).map((l) => ({ id: l.id, name: l.name, category: l.category, price: l.price, revenue: l.revenue, profit: l.profit, seller: l.seller_handle, public_handle: l.public_handle, flag_level: l.flag_level, flags: l.flags.map((f) => f.code), example: l.is_example }));
    },
  },
  {
    name: 'market_list_listings',
    description: 'List listings, optionally by status or category.',
    inputSchema: obj({ status: enumOf(STATES, 'filter'), category: enumOf(CATEGORIES, 'filter'), limit: num('default 50, max 500') }),
    run(ctx, a) {
      const where = []; const args = [];
      if (a.status) { where.push('status = ?'); args.push(a.status); }
      if (a.category) { where.push('category = ?'); args.push(a.category); }
      const rows = ctx.db.prepare(`SELECT * FROM market_listings ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...args, Math.min(a.limit || 50, 500));
      return plainAll(rows).map(view);
    },
  },
  {
    name: 'market_search',
    description: 'Search listings by words, category and asking-price range (approved listings by default). For the owner\'s own look-ups; it does not answer buyers or track anyone who asks.',
    inputSchema: obj({ query: str('words to look for in the name and description'), category: enumOf(CATEGORIES, 'filter'), min_price: num('minimum asking price'), max_price: num('maximum asking price'), status: enumOf(STATES, 'default approved'), limit: num('default 20, max 100') }),
    run(ctx, a) {
      const where = ['status = ?']; const args = [a.status || 'approved'];
      if (a.category) { where.push('category = ?'); args.push(a.category); }
      if (a.min_price !== undefined) { where.push('price_cents >= ?'); args.push(Math.round(a.min_price * 100)); }
      if (a.max_price !== undefined) { where.push('price_cents <= ?'); args.push(Math.round(a.max_price * 100)); }
      for (const w of String(a.query || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)) {
        where.push("(lower(name) LIKE ? ESCAPE '\\' OR lower(description) LIKE ? ESCAPE '\\')");
        const like = `%${w.replace(/[\\%_]/g, '\\$&')}%`;
        args.push(like, like);
      }
      const rows = ctx.db.prepare(`SELECT * FROM market_listings WHERE ${where.join(' AND ')} ORDER BY price_cents LIMIT ?`).all(...args, Math.min(a.limit || 20, 100));
      return plainAll(rows).map(view).map((l) => ({ id: l.id, name: l.name, category: l.category, description: l.description, age_months: l.age_months, revenue: l.revenue, profit: l.profit, price: l.price, public_handle: l.public_handle, status: l.status, self_reported: true, verified: false }));
    },
  },
  {
    name: 'market_get_listing',
    description: 'Show one listing in full with its red flags and history.',
    inputSchema: obj({ id: num('listing id') }, ['id']),
    run(ctx, a) { return { ...listing(ctx, a.id), events: events(ctx, a.id) }; },
  },
  {
    name: 'market_approve',
    description: 'Approve a pending listing and queue its public X post (280 characters or less, URLs count 23, no emails or phones, only the seller\'s public handle) plus a DM to the seller. Nothing is posted until queue_approve. Blocking red flags prevent approval; review flags need acknowledge_flags.',
    inputSchema: obj({ id: num('listing id'), approved_by: str('who approved it, in chat'), acknowledge_flags: bool('true when the owner has read the review-level red flags and still approves') }, ['id', 'approved_by']),
    run(ctx, a) {
      const l = listing(ctx, a.id);
      if (l.flag_level === 'block') throw new Error(`listing #${l.id} has blocking red flags (${l.flags.filter((f) => f.level === 'block').map((f) => f.code).join(', ')}); edit the text to remove them or reject it`);
      if (l.flag_level === 'review' && !a.acknowledge_flags) throw new Error(`listing #${l.id} has red flags to review (${l.flags.filter((f) => f.level === 'review').map((f) => `${f.code}: ${f.why}`).join('; ')}); read them with the owner, then approve with acknowledge_flags true`);
      return withinTx(ctx, () => {
        const updated = transition(ctx, a.id, 'approved', { by: a.approved_by, ack: l.flag_level === 'review' });
        const post = announce(ctx, updated);
        ctx.db.prepare('UPDATE market_listings SET announce_queue_id = ? WHERE id = ?').run(post.queued, a.id);
        const seller = dm(ctx, updated, 'approved');
        return { listing: listing(ctx, a.id), post_draft: post, seller_dm_draft: seller };
      });
    },
  },
  {
    name: 'market_reject',
    description: 'Reject a pending listing and queue a polite DM to the seller with the reason.',
    inputSchema: obj({ id: num('listing id'), rejected_by: str('who decided, in chat'), reason: str('short reason, shown to the seller') }, ['id', 'rejected_by']),
    run(ctx, a) {
      return withinTx(ctx, () => {
        const l = transition(ctx, a.id, 'rejected', { by: a.rejected_by, note: a.reason ? clip(a.reason, 200) : null });
        return { listing: l, seller_dm_draft: dm(ctx, l, 'rejected', a.reason) };
      });
    },
  },
  {
    name: 'market_mark_sold',
    description: 'Mark an approved listing sold (the seller told the owner). Records nothing about price or buyer and handles no money. Queues a DM to the seller.',
    inputSchema: obj({ id: num('listing id'), confirmed_by: str('who confirmed it, in chat') }, ['id', 'confirmed_by']),
    run(ctx, a) {
      return withinTx(ctx, () => {
        const l = transition(ctx, a.id, 'sold', { by: a.confirmed_by });
        return { listing: l, seller_dm_draft: dm(ctx, l, 'sold') };
      });
    },
  },
  {
    name: 'market_withdraw',
    description: 'Take a pending or approved listing down because the seller asked.',
    inputSchema: obj({ id: num('listing id'), by: str('who asked, in chat'), reason: str('optional note') }, ['id', 'by']),
    run(ctx, a) { return { listing: transition(ctx, a.id, 'withdrawn', { by: a.by, note: a.reason ? clip(a.reason, 200) : null }) }; },
  },
  {
    name: 'market_edit',
    description: 'Edit a pending or approved listing (typos, removing a flagged phrase). Text is re-checked: emails and phones removed, red flags re-evaluated. For an approved listing, follow with market_announce to queue a corrected post.',
    inputSchema: obj({ id: num('listing id'), edited_by: str('who edited it, in chat'), ...Object.fromEntries(Object.entries(FIELD_PROPS).filter(([k]) => k !== 'public_contact_ok')) }, ['id', 'edited_by']),
    run(ctx, a) {
      const l = listing(ctx, a.id);
      if (!['pending', 'approved'].includes(l.status)) throw new Error(`listing #${l.id} is ${l.status}; only pending or approved listings can be edited`);
      const cur = { name: l.name, description: l.description, category: l.category, age_months: l.age_months, monthly_revenue: l.revenue_cents / 100, monthly_profit: l.profit_cents / 100, asking_price: l.price_cents / 100, reason_for_selling: l.reason_for_selling, included: l.included, public_handle: l.public_handle, public_contact_ok: true, contact_preference: l.contact_preference ?? undefined };
      const patch = Object.fromEntries(Object.entries(a).filter(([k]) => k in FIELD_PROPS));
      const { fields, problems } = coerceFields({ ...cur, ...patch });
      if (problems.length) throw new Error(problems.join('; '));
      validateFields(fields);
      const row = toRow(fields, { seller: l.seller_handle, currency: l.currency, inboxId: l.inbox_id, isExample: l.is_example });
      const { flags, level } = flagsFor(row);
      ctx.db.prepare(`UPDATE market_listings SET public_handle = ?, name = ?, description = ?, category = ?, age_months = ?, revenue_cents = ?, profit_cents = ?, price_cents = ?,
        reason_for_selling = ?, included = ?, contact_preference = ?, flags = ?, flag_level = ?, redactions = ?, updated_at = ? WHERE id = ?`)
        .run(row.public_handle, row.name, row.description, row.category, row.age_months, row.revenue_cents, row.profit_cents, row.price_cents, row.reason_for_selling, JSON.stringify(row.included), row.contact_preference, JSON.stringify(flags), level, row.redactions, ctx.now(), a.id);
      event(ctx, a.id, l.status, `edited: ${Object.keys(patch).join(', ') || 'nothing'}`);
      logAction(ctx.db, a.edited_by, 'market_edit', { id: a.id, fields: Object.keys(patch), flag_level: level }, ctx.now());
      const out = { listing: listing(ctx, a.id) };
      if (l.status === 'approved') out.note = 'This listing is already approved: run market_announce to queue a corrected public post.';
      return out;
    },
  },
  {
    name: 'market_announce',
    description: 'Queue (or re-queue after an edit) the public X post for an approved listing. Queued only; needs queue_approve.',
    inputSchema: obj({ id: num('listing id') }, ['id']),
    run(ctx, a) {
      const l = listing(ctx, a.id);
      if (l.status !== 'approved') throw new Error(`listing #${l.id} is ${l.status}; only approved listings can be announced`);
      if (l.flag_level === 'block') throw new Error(`listing #${l.id} has blocking red flags; edit it first`);
      const post = announce(ctx, l);
      ctx.db.prepare('UPDATE market_listings SET announce_queue_id = ? WHERE id = ?').run(post.queued, a.id);
      return post;
    },
  },
  {
    name: 'market_reply_seller',
    description: 'Queue a DM draft to a seller (an intake question, a status update, an answer). Never sent by software: the owner approves it, then sends it in X. Emails and phone numbers are removed; do not use this to ask for money, secrets or card details.',
    inputSchema: obj({ seller: str('the seller\'s handle'), text: str('the DM text'), listing_id: num('optional related listing') }, ['seller', 'text']),
    run(ctx, a) {
      const r = redactContacts(a.text);
      return queueDraft(ctx, { service: 'market', kind: 'dm', to: normHandle(a.seller), text: r.text, ref: a.listing_id ? `listing:${a.listing_id}` : null }, owner(ctx));
    },
  },
  {
    name: 'market_stats',
    description: 'Counts: listings by status and category, flagged listings, pending approvals in the queue, announcements posted, median asking price of approved listings.',
    inputSchema: obj({}),
    run(ctx) {
      const all = plainAll(ctx.db.prepare('SELECT * FROM market_listings').all());
      const by = (k) => all.reduce((m, r) => { m[r[k]] = (m[r[k]] || 0) + 1; return m; }, {});
      const approved = all.filter((r) => r.status === 'approved').map((r) => r.price_cents).sort((x, y) => x - y);
      const median = approved.length ? approved[Math.floor((approved.length - 1) / 2)] : null;
      const q = (sql) => ctx.db.prepare(sql).get().n;
      return {
        listings: all.length, by_status: by('status'), by_category: by('category'), by_flag_level: by('flag_level'),
        awaiting_review: all.filter((r) => r.status === 'pending').length,
        flagged_pending: all.filter((r) => r.status === 'pending' && ['review', 'block'].includes(r.flag_level)).length,
        approved_median_asking_price: median === null ? null : fmtMoney(median, currency(ctx)),
        announcements_posted: all.filter((r) => r.announced_at).length,
        queue_pending: q("SELECT COUNT(*) AS n FROM outbox WHERE service = 'market' AND status = 'pending'"),
        examples: all.filter((r) => r.is_example).length,
        scope: 'seller pitches only: no buyer inquiries, offers, introductions or money are tracked',
      };
    },
  },
  {
    name: 'market_load_examples',
    description: 'Load the clearly labeled EXAMPLE DATA listings (fake companies, fake handles) as pending listings so you can try the review flow. Never use them for real posting.',
    inputSchema: obj({}),
    run(ctx) {
      const ids = [];
      for (const e of EXAMPLES) {
        const { fields, problems } = coerceFields(e);
        if (problems.length) throw new Error(`bad example "${e.name}": ${problems.join('; ')}`);
        validateFields(fields);
        const row = toRow(fields, { seller: e.seller, currency: 'USD', inboxId: null, isExample: true });
        row.name = `[EXAMPLE] ${row.name}`.slice(0, 60);
        const have = ctx.db.prepare('SELECT id FROM market_listings WHERE is_example = 1 AND name = ?').get(row.name);
        if (have) continue;
        ids.push(withinTx(ctx, () => insertListing(ctx, row, owner(ctx))));
      }
      return { loaded: ids, note: 'EXAMPLE DATA: fake companies for trying the flow. Reject or withdraw them before going live.' };
    },
  },
];

/** When an announcement leaves the outbox, remember when. Called by the core after a real post. */
function onQueueApproved(ctx, item) {
  const m = /^listing:(\d+)$/.exec(item.ref || '');
  if (m && item.kind === 'post' && item.status === 'posted') {
    ctx.db.prepare('UPDATE market_listings SET announced_at = ? WHERE id = ?').run(ctx.now(), Number(m[1]));
    logAction(ctx.db, 'publisher', 'market_announced', { id: Number(m[1]), queue: item.id }, ctx.now());
  }
}

export default {
  name: 'market',
  schema,
  commands,
  onQueueApproved,
  instructions: 'market: a free seller-pitch board only. Never handle money, escrow, fees or commissions; never introduce, match or forward between buyers and sellers; never track buyer inquiries; always say it is unverified and not a broker. Never ask a seller for a seed phrase, private key, card or upfront fee. Never call market_approve for the owner without their explicit yes for that listing.',
};

export { LEVELS };
