import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx, PITCH, submitPitch } from './helpers.mjs';
import { parseMoney, parseAgeMonths, parseIncluded, parseHandle, parseCategory, parsePitchText, coerceFields, QUESTIONS } from '../src/pitch.mjs';

test('parsers: money, age, handle, category, included', () => {
  assert.equal(parseMoney('$4.5k a month'), 4500);
  assert.equal(parseMoney('12,000'), 12000);
  assert.equal(parseMoney('1.2m'), 1200000);
  assert.equal(parseMoney('about 4,500 USD'), 4500);
  assert.equal(parseMoney('none'), null);
  assert.equal(parseAgeMonths('18 months'), 18);
  assert.equal(parseAgeMonths('3 years'), 36);
  assert.equal(parseAgeMonths('1.5 yrs'), 18);
  assert.equal(parseHandle('@Jane_Doe'), 'Jane_Doe');
  assert.equal(parseHandle('https://x.com/jane_doe'), 'jane_doe');
  assert.equal(parseHandle('not a handle!'), null);
  assert.equal(parseHandle('this_handle_is_way_too_long'), null);
  assert.equal(parseCategory('Shopify store'), 'ecommerce');
  assert.equal(parseCategory('newsletter'), 'newsletter');
  assert.equal(parseCategory('???'), null);
  assert.deepEqual(parseIncluded('source code, the domain and 500 users, twitter account').sort(), ['code', 'domain', 'social_accounts', 'users']);
});

test('a "Key: value" DM is parsed into typed fields and unknown lines are reported', () => {
  const dm = ['Name: AcmeNotes', 'What it does: note app for students', 'Category: app', 'Age: 2 years', 'MRR: $3k', 'Profit: 1,800', 'Asking price: $60k', 'Reason: moving on', 'Included: code, domain', 'Handle: @jane_doe', 'OK to show handle: yes', 'random chatter'].join('\n');
  const p = parsePitchText(dm);
  assert.equal(p.fields.name, 'AcmeNotes');
  assert.deepEqual(p.unplaced, ['random chatter']);
  const { fields, problems } = coerceFields(p.fields);
  assert.deepEqual(problems, []);
  assert.equal(fields.age_months, 24);
  assert.equal(fields.monthly_revenue, 3000);
  assert.equal(fields.asking_price, 60000);
  assert.equal(fields.public_contact_ok, true);
});

test('intake_next walks the questions in order, one at a time, until complete', async () => {
  const t = testCtx();
  let r = await t.run('market_intake_next', {});
  assert.equal(r.complete, false);
  assert.equal(r.next_question.field, QUESTIONS[0].field);
  assert.equal(r.missing.length, QUESTIONS.length);
  r = await t.run('market_intake_next', { name: 'AcmeNotes', description: 'A note app for students.', category: 'app' });
  assert.equal(r.next_question.field, 'age_months');
  assert.match(r.disclaimer, /not a broker/);
  r = await t.run('market_intake_next', { ...PITCH });
  assert.equal(r.complete, true);
  assert.equal(r.next_question, null);
  assert.ok(r.preview_flags);
  r = await t.run('market_intake_next', { text: 'Price: lots', category: 'weird thing' });
  assert.equal(r.problems.length, 2);
});

test('submitting a relayed DM saves a pending listing, routes the inbox message, and records the sender', async () => {
  const t = testCtx();
  const dm = ['Name: AcmeNotes', 'What it does: note app for students with 500 users', 'Category: app', 'Age: 20 months', 'Revenue: $3,000', 'Profit: $1,800', 'Price: $60,000', 'Reason: moving on', 'Included: code, domain, users', 'Handle: @jane_doe', 'OK to show handle: yes'].join('\n');
  const m = await t.run('inbox_relay', { channel: 'dm', from: '@jane_doe', text: dm, service: 'market' });
  const r = await t.run('market_submit_listing', { inbox_id: m.id });
  assert.equal(r.listing.status, 'pending');
  assert.equal(r.listing.seller_handle, 'jane_doe');
  assert.equal(r.listing.price_cents, 6000000);
  assert.equal(r.listing.self_reported, true);
  assert.equal(r.listing.verified, false);
  assert.equal((await t.run('inbox_list', { service: 'market' }))[0].ref, `listing:${r.listing.id}`);
  assert.equal((await t.run('market_review_queue', {})).length, 1);
});

test('missing answers, no consent, bad handle and duplicates are refused', async () => {
  const t = testCtx();
  await assert.rejects(t.run('market_submit_listing', { seller: 'a', name: 'Only name' }), /missing: description/);
  await assert.rejects(submitPitch(t, { public_contact_ok: false }), /did not agree/);
  await assert.rejects(submitPitch(t, { public_handle: 'bad handle!' }), /not a valid X handle/);
  await assert.rejects(submitPitch(t, { asking_price: 0 }), /more than 0/);
  await assert.rejects(t.run('market_submit_listing', { ...PITCH, seller: undefined }), /seller is required/);
  await submitPitch(t);
  await assert.rejects(submitPitch(t), /already has a pending or approved listing/);
  assert.equal((await t.run('market_list_listings', {})).length, 1);
});

test('emails and phone numbers in a pitch never reach the database; the listing notes it', async () => {
  const t = testCtx();
  const r = await submitPitch(t, { description: 'Note app. Email me at jane@example.com or call +1 555 010 0199.', contact_preference: 'text 555-010-0199' });
  assert.doesNotMatch(JSON.stringify(r.listing), /jane@example|555/);
  assert.ok(r.listing.redactions >= 3);
  assert.ok(r.listing.flags.some((f) => f.code === 'contact_info_removed' && f.level === 'info'));
  assert.equal(r.listing.flagged, false);
  const raw = t.ctx.db.prepare('SELECT description, contact_preference FROM market_listings').get();
  assert.doesNotMatch(`${raw.description} ${raw.contact_preference}`, /example\.com|555/);
});

test('red flags on intake mark the listing flagged and are shown in the review queue', async () => {
  const t = testCtx();
  const r = await submitPitch(t, { description: 'Great app. Send your seed phrase to verify and pay an upfront fee at https://paypal.me/x' });
  assert.equal(r.listing.flag_level, 'block');
  assert.equal(r.listing.flagged, true);
  const q = await t.run('market_review_queue', { flagged_only: true });
  assert.equal(q.length, 1);
  assert.ok(q[0].flags.includes('seed_phrase_or_key') && q[0].flags.includes('offplatform_payment_link'));
});
