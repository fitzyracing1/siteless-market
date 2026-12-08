import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx, submitPitch } from './helpers.mjs';
import { NEXT, STATES } from '../src/service.mjs';

test('state machine table: pending -> approved/rejected/withdrawn, approved -> sold/withdrawn, the rest are final', () => {
  assert.deepEqual(STATES, ['pending', 'approved', 'rejected', 'sold', 'withdrawn']);
  assert.deepEqual(NEXT.pending, ['approved', 'rejected', 'withdrawn']);
  assert.deepEqual(NEXT.approved, ['sold', 'withdrawn']);
  for (const s of ['rejected', 'sold', 'withdrawn']) assert.deepEqual(NEXT[s], []);
});

test('happy path: pending -> approved -> sold, with history, and no money or buyer recorded', async () => {
  const t = testCtx();
  const { listing } = await submitPitch(t);
  await t.run('market_approve', { id: listing.id, approved_by: 'owner in chat' });
  const sold = await t.run('market_mark_sold', { id: listing.id, confirmed_by: 'owner in chat' });
  assert.equal(sold.listing.status, 'sold');
  const full = await t.run('market_get_listing', { id: listing.id });
  assert.deepEqual(full.events.map((e) => e.status), ['pending', 'approved', 'sold']);
  assert.ok(!Object.keys(full).some((k) => /buyer|offer|inquiry|sale_price/i.test(k)));
});

test('invalid moves are refused with the allowed next states', async () => {
  const t = testCtx();
  const { listing } = await submitPitch(t);
  await assert.rejects(t.run('market_mark_sold', { id: listing.id, confirmed_by: 'o' }), /pending; it can move to approved, rejected, withdrawn/);
  await t.run('market_reject', { id: listing.id, rejected_by: 'o', reason: 'not a fit' });
  await assert.rejects(t.run('market_approve', { id: listing.id, approved_by: 'o' }), /rejected; it can move to nothing \(final\)/);
  await assert.rejects(t.run('market_get_listing', { id: 999 }), /no listing #999/);
  await assert.rejects(t.run('market_approve', { id: listing.id }), /approved_by/);
});

test('withdraw works from pending and approved; sold and withdrawn are final', async () => {
  const t = testCtx();
  const a = (await submitPitch(t)).listing;
  const b = (await submitPitch(t, { name: 'Second Co' })).listing;
  assert.equal((await t.run('market_withdraw', { id: a.id, by: 'owner' })).listing.status, 'withdrawn');
  await t.run('market_approve', { id: b.id, approved_by: 'o' });
  assert.equal((await t.run('market_withdraw', { id: b.id, by: 'owner', reason: 'seller asked' })).listing.status, 'withdrawn');
  await assert.rejects(t.run('market_withdraw', { id: b.id, by: 'o' }), /withdrawn; it can move to nothing/);
});

test('edit: re-checks text and flags; only pending or approved listings can be edited', async () => {
  const t = testCtx();
  const { listing } = await submitPitch(t, { description: 'Great app. Pay an upfront fee please.' });
  assert.equal(listing.flag_level, 'block');
  await assert.rejects(t.run('market_approve', { id: listing.id, approved_by: 'o' }), /blocking red flags/);
  const e = await t.run('market_edit', { id: listing.id, edited_by: 'owner', description: 'Great note app for students, email me at jane@example.com' });
  assert.equal(e.listing.flag_level, 'info');
  assert.doesNotMatch(e.listing.description, /example\.com/);
  await t.run('market_approve', { id: listing.id, approved_by: 'owner' });
  const e2 = await t.run('market_edit', { id: listing.id, edited_by: 'owner', asking_price: 55000 });
  assert.equal(e2.listing.price_cents, 5500000);
  assert.match(e2.note, /market_announce/);
  await t.run('market_mark_sold', { id: listing.id, confirmed_by: 'o' });
  await assert.rejects(t.run('market_edit', { id: listing.id, edited_by: 'o', name: 'Nope' }), /only pending or approved/);
});

test('search and stats cover listings only', async () => {
  const t = testCtx();
  const ids = [];
  for (const [name, category, price] of [['Alpha Notes', 'app', 20000], ['Beta Shop', 'ecommerce', 90000], ['Gamma Letter', 'newsletter', 5000]]) {
    const { listing } = await submitPitch(t, { name, category, asking_price: price, monthly_profit: 100, monthly_revenue: 500 });
    ids.push(listing.id);
  }
  await t.run('market_approve', { id: ids[0], approved_by: 'o' });
  await t.run('market_approve', { id: ids[1], approved_by: 'o', acknowledge_flags: true });
  assert.deepEqual((await t.run('market_search', {})).map((l) => l.name), ['Alpha Notes', 'Beta Shop']);
  assert.deepEqual((await t.run('market_search', { max_price: 30000 })).map((l) => l.name), ['Alpha Notes']);
  assert.deepEqual((await t.run('market_search', { category: 'ecommerce' })).map((l) => l.name), ['Beta Shop']);
  assert.deepEqual((await t.run('market_search', { query: 'letter', status: 'pending' })).map((l) => l.name), ['Gamma Letter']);
  const s = await t.run('market_stats', {});
  assert.equal(s.listings, 3);
  assert.deepEqual(s.by_status, { approved: 2, pending: 1 });
  assert.equal(s.awaiting_review, 1);
  assert.equal(s.approved_median_asking_price, '$20,000');
  assert.match(s.scope, /no buyer inquiries/);
});
