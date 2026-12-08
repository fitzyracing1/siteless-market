import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAnnouncement, fmtMoney, fmtAge, sellerDm, DISCLAIMER } from '../src/draft.mjs';
import { xLength } from '../vendor/siteless-core/index.mjs';
import { testCtx, submitPitch } from './helpers.mjs';

const L = { id: 7, name: 'AcmeNotes', description: 'A simple note app for students.', category: 'app', age_months: 20, revenue_cents: 300000, profit_cents: 180000, price_cents: 6000000, currency: 'USD', public_handle: 'jane_doe', is_example: false };

test('the announcement fits 280 characters even with very long names and descriptions', () => {
  const long = { ...L, name: 'N'.repeat(300), description: 'word '.repeat(400) };
  const text = buildAnnouncement(long);
  assert.ok(xLength(text) <= 280, String(xLength(text)));
  assert.match(text, /Contact @jane_doe directly/);
});

test('wide characters (emoji, CJK) count double and still fit', () => {
  const text = buildAnnouncement({ ...L, name: '🚀'.repeat(30), description: '笔记应用'.repeat(60) });
  assert.ok(xLength(text) <= 280, String(xLength(text)));
});

test('a board link counts as 23 characters toward the limit', () => {
  const url = 'https://example.com/a/very/long/path/that/would/be/long/if/counted/literally/for/sure/and/more/and/more';
  const withUrl = buildAnnouncement(L, { boardUrl: url });
  const without = buildAnnouncement(L);
  assert.equal(xLength(withUrl) - xLength(without), 23 + 1);
  assert.ok(xLength(withUrl) <= 280);
  const crowded = buildAnnouncement({ ...L, description: 'word '.repeat(100) }, { boardUrl: url });
  assert.ok(xLength(crowded) <= 280);
  assert.ok(crowded.endsWith(url));
});

test('the 280 limit is enforced by the queue too (a hand-edited post over the limit is refused)', async () => {
  const t = testCtx();
  const { listing } = await submitPitch(t);
  const { post_draft } = await t.run('market_approve', { id: listing.id, approved_by: 'o' });
  await assert.rejects(t.run('queue_edit', { id: post_draft.queued, text: 'x'.repeat(281) }), /281 characters|limit/);
  await assert.rejects(t.run('queue_edit', { id: post_draft.queued, text: `${'x'.repeat(260)} https://example.com/${'y'.repeat(100)}` }), /limit/);
  const ok = await t.run('queue_edit', { id: post_draft.queued, text: `${'x'.repeat(256)} https://e.co/${'y'.repeat(50)}` });
  assert.equal(ok.length, 280);
});

test('public posts never contain emails, phones, links or other handles', () => {
  const text = buildAnnouncement({ ...L, name: 'Acme (mail a@b.com)', description: 'Call 555-010-0199, see https://evil.example/x, thanks @other_person and @jane_doe.' });
  assert.doesNotMatch(text, /a@b\.com|555|https?:|evil|other_person/);
  assert.equal([...text.matchAll(/@\w+/g)].map((m) => m[0]).filter((h) => h !== '@jane_doe').length, 0);
});

test('example listings are labeled EXAMPLE DATA in the post', () => {
  assert.match(buildAnnouncement({ ...L, is_example: true }), /^EXAMPLE DATA: /);
});

test('money and age formatting', () => {
  assert.equal(fmtMoney(6000000, 'USD', { compact: true }), '$60k');
  assert.equal(fmtMoney(420000, 'USD', { compact: true }), '$4,200');
  assert.equal(fmtMoney(250000000, 'USD', { compact: true }), '$2.5M');
  assert.equal(fmtMoney(-10000, 'EUR'), '-100 EUR');
  assert.equal(fmtAge(20), '20mo old');
  assert.equal(fmtAge(36), '3y old');
});

test('seller DMs carry the disclaimer and never ask for money, secrets or card details', () => {
  const dm = sellerDm('approved', L);
  assert.match(dm, /not a broker/);
  assert.match(DISCLAIMER, /unverified/);
  assert.match(DISCLAIMER, /no legal or financial advice/);
  assert.match(DISCLAIMER, /does not handle payments, escrow, fees or commissions/);
  assert.doesNotMatch(dm, /please pay|send (?:us )?money|card number/i);
});
