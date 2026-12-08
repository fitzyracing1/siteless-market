import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactContacts, publicText } from '../src/redact.mjs';

test('redaction removes emails, including spelled-out ones', () => {
  const r = redactContacts('mail me at jane.doe+biz@example.com or jane at example dot com, thanks');
  assert.doesNotMatch(r.text, /example|jane\.doe/);
  assert.equal(r.emails, 2);
  assert.match(r.text, /\[email removed\]/);
});

test('redaction removes phone numbers in common formats', () => {
  for (const p of ['+1 (555) 010-0199', '555-010-0199', '555.010.0199', '+351 912 345 678', '+15550100199']) {
    const r = redactContacts(`call ${p} now`);
    assert.equal(r.phones, 1, p);
    assert.doesNotMatch(r.text, /\d{3}/, p);
  }
});

test('redaction leaves money, ages, dates and counts alone', () => {
  const t = 'Asking $1,200,000 or 1200000, revenue 4,500 a month, 18 months old, founded 2026-12-08, 12,000 users';
  const r = redactContacts(t);
  assert.equal(r.text, t);
  assert.equal(r.changed, false);
});

test('redaction also removes payment-card numbers (core Luhn check)', () => {
  const r = redactContacts('card 4242 4242 4242 4242 please');
  assert.equal(r.cards, 1);
  assert.doesNotMatch(r.text, /4242/);
});

test('public text: no links, no emails or phones, and no handles except the seller\'s own opted-in handle', () => {
  const t = 'Great tool, see https://example.com/pitch and www.example.org, mail a@b.co, call 555-010-0199. Thanks @someone_else and @Jane_Doe!';
  const out = publicText(t, 'jane_doe');
  assert.doesNotMatch(out, /https?:|www\.|@b\.co|555|someone_else/);
  assert.match(out, /@Jane_Doe/);
  assert.doesNotMatch(publicText('ping @jane_doe', null), /@jane_doe/);
});
