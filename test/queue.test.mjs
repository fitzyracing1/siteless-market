import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCtx, fakeFetch, submitPitch } from './helpers.mjs';
import service from '../src/service.mjs';
import { xLength } from '../vendor/siteless-core/index.mjs';

test('approving queues a public post and a seller DM; nothing is posted or sent by approval', async () => {
  const fetch = fakeFetch([]);
  const t = testCtx({ fetch });
  const { listing } = await submitPitch(t);
  const r = await t.run('market_approve', { id: listing.id, approved_by: 'owner in chat' });
  assert.equal(r.listing.status, 'approved');
  assert.equal(r.post_draft.kind, 'post');
  assert.equal(r.post_draft.status, 'pending');
  assert.equal(r.seller_dm_draft.kind, 'dm');
  const q = await t.run('queue_list', { service: 'market' });
  assert.deepEqual(q.map((i) => [i.kind, i.status]), [['post', 'pending'], ['dm', 'pending']]);
  assert.equal(q[1].to_handle, 'jane_doe');
  assert.equal(fetch.calls.length, 0, 'approving a listing must not touch the network');
  assert.equal(r.listing.announce_queue_id, r.post_draft.queued);
});

test('the post names the seller\'s public handle, says unverified and not a broker, and is within 280', async () => {
  const t = testCtx();
  const { listing } = await submitPitch(t);
  const { post_draft } = await t.run('market_approve', { id: listing.id, approved_by: 'o' });
  assert.match(post_draft.text, /Contact @jane_doe directly/);
  assert.match(post_draft.text, /Unverified, self-reported\. Free board, not a broker/);
  assert.match(post_draft.text, /\$60k/);
  assert.ok(xLength(post_draft.text) <= 280);
});

test('queue_approve on the post is a dry run by default (nothing sent); the DM becomes ready_to_send for the owner to send by hand', async () => {
  const fetch = fakeFetch([]);
  const t = testCtx({ fetch });
  const { listing } = await submitPitch(t);
  const r = await t.run('market_approve', { id: listing.id, approved_by: 'o' });
  const post = await t.run('queue_approve', { id: r.post_draft.queued, approved_by: 'owner in chat' });
  assert.equal(post.dryRun, true);
  assert.equal(fetch.calls.length, 0);
  const dm = await t.run('queue_approve', { id: r.seller_dm_draft.queued, approved_by: 'owner in chat' });
  assert.equal(dm.status, 'ready_to_send');
  assert.match(dm.note, /never sent by this software/);
  assert.equal((await t.run('queue_mark_sent', { id: r.seller_dm_draft.queued })).status, 'sent');
});

test('the post is only sent live after queue_approve, and the listing records when it was announced', async () => {
  const fetch = fakeFetch([['api.x.com/2/tweets', { status: 201, json: { data: { id: '123' } } }]]);
  const env = { SITELESS_X_PUBLISH: 'live', X_API_KEY: 'k', X_API_SECRET: 's', X_ACCESS_TOKEN: 't', X_ACCESS_TOKEN_SECRET: 'ts' };
  const t = testCtx({ fetch, env });
  const { listing } = await submitPitch(t);
  const r = await t.run('market_approve', { id: listing.id, approved_by: 'o' });
  assert.equal(fetch.calls.length, 0);
  const posted = await t.run('queue_approve', { id: r.post_draft.queued, approved_by: 'owner in chat' });
  assert.equal(posted.status, 'posted');
  assert.equal(fetch.calls.length, 1);
  assert.equal(JSON.parse(fetch.calls[0].init.body).text, r.post_draft.text);
  service.onQueueApproved(t.ctx, { id: r.post_draft.queued, kind: 'post', status: 'posted', ref: `listing:${listing.id}` });
  assert.ok((await t.run('market_get_listing', { id: listing.id })).announced_at);
  assert.equal((await t.run('market_stats', {})).announcements_posted, 1);
});

test('blocking red flags cannot be approved; review flags need an acknowledgement; nothing is queued either way', async () => {
  const t = testCtx();
  const blocked = (await submitPitch(t, { name: 'Bad Co', description: 'Send your seed phrase to unlock.' })).listing;
  await assert.rejects(t.run('market_approve', { id: blocked.id, approved_by: 'o', acknowledge_flags: true }), /blocking red flags \(seed_phrase_or_key\)/);
  const review = (await submitPitch(t, { name: 'Odd Co', monthly_profit: 9000, monthly_revenue: 3000 })).listing;
  assert.equal(review.flag_level, 'review');
  await assert.rejects(t.run('market_approve', { id: review.id, approved_by: 'o' }), /acknowledge_flags/);
  assert.equal((await t.run('queue_list', { service: 'market' })).length, 0);
  const ok = await t.run('market_approve', { id: review.id, approved_by: 'owner in chat', acknowledge_flags: true });
  assert.equal(ok.listing.status, 'approved');
  assert.equal((await t.run('queue_list', { service: 'market' })).length, 2);
});

test('rejecting queues a DM with the reason and posts nothing', async () => {
  const t = testCtx();
  const { listing } = await submitPitch(t);
  const r = await t.run('market_reject', { id: listing.id, rejected_by: 'o', reason: 'numbers do not add up' });
  assert.equal(r.seller_dm_draft.kind, 'dm');
  assert.match(r.seller_dm_draft.text, /numbers do not add up/);
  assert.deepEqual((await t.run('queue_list', { service: 'market' })).map((i) => i.kind), ['dm']);
});

test('a failed draft rolls the approval back (no half-approved listing)', async () => {
  const t = testCtx();
  const { listing } = await submitPitch(t);
  await t.run('market_approve', { id: listing.id, approved_by: 'o' });
  await t.run('market_withdraw', { id: listing.id, by: 'o' });
  // the same pitch again would queue identical post text: the queue refuses duplicates, so the approval must roll back
  const dup = (await submitPitch(t)).listing;
  await assert.rejects(t.run('market_approve', { id: dup.id, approved_by: 'o' }), /already in the queue/);
  const after = await t.run('market_get_listing', { id: dup.id });
  assert.equal(after.status, 'pending');
  assert.deepEqual(after.events.map((e) => e.status), ['pending']);
});

test('reply_seller queues a DM draft only, redacts contact details, and removes card numbers', async () => {
  const t = testCtx();
  const r = await t.run('market_reply_seller', { seller: '@jane_doe', text: 'Thanks! Please call me on 555-010-0199 or mail me@example.com. Which category fits best?' });
  assert.equal(r.kind, 'dm');
  assert.equal(r.status, 'pending');
  assert.doesNotMatch(r.text, /555|example\.com/);
  const c = await t.run('market_reply_seller', { seller: 'jane_doe', text: 'card 4242 4242 4242 4242 is not needed' });
  assert.match(c.text, /\[card number removed\]/);
  assert.doesNotMatch(c.text, /4242/);
});
