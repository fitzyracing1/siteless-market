import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFlags } from '../src/flags.mjs';

const base = { name: 'Acme', description: 'A note app with 500 users.', reason_for_selling: 'New project.', contact_preference: '', included: ['code'], revenue_cents: 300000, profit_cents: 180000, price_cents: 6000000, age_months: 20, public_handle: 'jane', seller_handle: 'jane', redactions: 0 };
const codes = (o) => evaluateFlags({ ...base, ...o }).flags.map((f) => f.code);

test('a clean pitch has no flags', () => {
  const r = evaluateFlags(base);
  assert.deepEqual(r.flags, []);
  assert.equal(r.level, 'none');
});

test('seed phrase, private key and wallet password asks are blocking', () => {
  for (const d of ['send me your seed phrase', 'we need the recovery phrase', 'share the private key', 'wallet password required', 'your 12 word backup']) {
    const r = evaluateFlags({ ...base, description: d });
    assert.ok(r.flags.some((f) => f.code === 'seed_phrase_or_key'), d);
    assert.equal(r.level, 'block');
  }
});

test('crypto payment asks and wallet addresses are blocking, but a crypto business is not', () => {
  for (const d of ['pay in bitcoin only', 'send USDT to this wallet', `wallet 0x${'a'.repeat(40)}`, 'transfer 2 ETH first']) assert.ok(codes({ description: d }).includes('crypto_payment'), d);
  assert.deepEqual(codes({ description: 'A newsletter about crypto markets with 4k readers' }), []);
});

test('upfront-fee requests are blocking', () => {
  for (const d of ['pay a small upfront fee', 'refundable deposit fee', 'you must pay me first', 'send a deposit to proceed', 'there is a verification fee', 'fee to unlock the files']) assert.ok(codes({ reason_for_selling: d }).includes('upfront_fee'), d);
  assert.deepEqual(codes({ reason_for_selling: 'I want to retire and have no fees to pay' }), []);
});

test('off-platform payment links are blocking; other links are not', () => {
  for (const u of ['https://paypal.me/someone', 'pay at cash.app/$someone', 'https://buy.stripe.com/abc', 'venmo.com/u/x']) {
    const r = evaluateFlags({ ...base, description: `Pay here ${u}` });
    assert.ok(r.flags.some((f) => f.code === 'offplatform_payment_link'), u);
    assert.equal(r.level, 'block');
  }
  assert.deepEqual(codes({ description: 'Demo at https://acmenotes.example.com/demo' }), []);
});

test('payment-app mentions, shortened links, private chat apps, guarantees and pressure need review', () => {
  assert.ok(codes({ description: 'we take Western Union or gift cards' }).includes('payment_app_mention'));
  assert.ok(codes({ description: 'see https://bit.ly/abc123' }).includes('shortened_link'));
  assert.ok(codes({ contact_preference: 'message me on Telegram' }).includes('offplatform_contact'));
  assert.ok(codes({ description: 'guaranteed income, risk-free' }).includes('guarantee_language'));
  assert.ok(codes({ description: 'act now, must sell today' }).includes('urgency_pressure'));
  assert.equal(evaluateFlags({ ...base, description: 'act now' }).level, 'review');
});

test('impossible revenue claims: profit above revenue, huge revenue, brand-new with big revenue, price below one month of profit', () => {
  assert.ok(codes({ profit_cents: 400000 }).includes('impossible_revenue'));
  assert.ok(codes({ revenue_cents: 900_000_000, profit_cents: 1 }).includes('impossible_revenue'));
  assert.ok(codes({ age_months: 1, revenue_cents: 10_000_000, profit_cents: 5_000_000 }).includes('impossible_revenue'));
  assert.ok(codes({ price_cents: 100000 }).includes('too_good_to_be_true'));
  assert.deepEqual(codes({ revenue_cents: 0, profit_cents: 0, price_cents: 100000 }), []);
});

test('public handle that is not the sender is flagged (impersonation), redactions are info only', () => {
  assert.ok(codes({ public_handle: 'someone_else' }).includes('handle_mismatch'));
  assert.equal(codes({ public_handle: 'JANE' }).includes('handle_mismatch'), false);
  const r = evaluateFlags({ ...base, redactions: 2 });
  assert.equal(r.level, 'info');
});
