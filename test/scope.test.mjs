// The board is seller-pitch only: no buyer side, no money.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { testCtx } from './helpers.mjs';

test('no tool exists for buyer inquiries, offers, introductions, matching, forwarding, payments or escrow', () => {
  const { registry } = testCtx();
  const names = registry.COMMANDS.map((c) => c.name).filter((n) => n.startsWith('market_'));
  assert.ok(names.length >= 14);
  for (const n of names) assert.doesNotMatch(n, /buyer|inquir|offer|intro|match|forward|escrow|pay|commission|fee|invoice|bid/, n);
});

test('no tool takes a buyer, offer, bid, payment or contact-forwarding argument', () => {
  const { registry } = testCtx();
  for (const c of registry.COMMANDS.filter((x) => x.service === 'market')) {
    for (const p of Object.keys(c.inputSchema.properties)) assert.doesNotMatch(p, /buyer|offer|bid|payment|escrow|commission|email|phone|forward/i, `${c.name}.${p}`);
  }
});

test('the database has no tables for buyers, offers, inquiries or payments', () => {
  const t = testCtx();
  const tables = t.ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  assert.ok(tables.includes('market_listings'));
  for (const n of tables) assert.doesNotMatch(n, /buyer|offer|inquir|payment|escrow|intro|match/, n);
});

test('the README, skills and service instructions state the scope and the disclaimer', () => {
  const readme = readFileSync('README.md', 'utf8').replace(/[\s>*]+/g, ' ');
  for (const re of [/free listing board/i, /not a broker/i, /self-reported/i, /unverified/i, /no legal or financial advice/i, /contact the seller directly|contact sellers directly|contact the seller/i, /MIT/]) assert.match(readme, re);
  const skill = readFileSync('grok-bot/siteless-market/SKILL.md', 'utf8');
  assert.match(skill, /no buyer side/i);
  assert.match(skill, /do not (?:\w+ )*introduce/i);
  const { registry } = testCtx();
  assert.match(registry.instructions.join('\n'), /never introduce/);
});

test('sample data is clearly labeled and only uses fake handles', async () => {
  const { EXAMPLES } = await import('../src/examples.mjs');
  assert.ok(EXAMPLES.length >= 3);
  assert.match(readFileSync('src/examples.mjs', 'utf8'), /EXAMPLE DATA/);
  assert.ok(EXAMPLES.some((e) => /seed phrase/i.test(e.reason_for_selling)), 'includes a scammy example to show the flags');
  const t = testCtx();
  const r = await t.run('market_load_examples', {});
  assert.equal(r.loaded.length, EXAMPLES.length);
  assert.deepEqual((await t.run('market_load_examples', {})).loaded, [], 'loading twice adds nothing');
  const all = await t.run('market_list_listings', {});
  assert.ok(all.every((l) => l.is_example && l.name.startsWith('[EXAMPLE]')));
  const q = await t.run('market_review_queue', { flagged_only: true });
  assert.equal(q.length, 1);
  assert.equal(q[0].flag_level, 'block');
});

test('the repo ships an MIT license', () => {
  assert.match(readFileSync('LICENSE', 'utf8'), /^MIT License/);
  assert.ok(readdirSync('.').includes('LICENSE'));
});
