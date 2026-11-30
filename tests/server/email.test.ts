import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auctionEmail } from '../../lib/email-template';
import { dollarsToCents } from '../../lib/auction';

test('money conversion accepts decimal cents without floating point rounding and rejects invalid amounts', () => {
  assert.equal(dollarsToCents('19.99'), 1999);
  assert.equal(dollarsToCents('1.1'), 110);
  for (const value of ['0', '-1', '1.001', '1e4', 'Infinity', '1000000', '']) assert.throws(() => dollarsToCents(value));
});

test('auction templates escape item content and use stable order and item links', () => {
  const job = { kind: 'outbid' as const, item_title: '<script>alert("x")</script>', amount: 1999, item_id: 'item-id', order_id: 'order-id' };
  const outbid = auctionEmail(job, 'https://auction.example.com');
  assert.match(outbid.subject, /outbid/);
  assert.match(outbid.text, /\$19.99/);
  assert.match(outbid.text, /https:\/\/auction.example.com\/items\/item-id/);
  assert.ok(!outbid.html.includes('<script>'));
  const winner = auctionEmail({ ...job, kind: 'winner' }, 'https://auction.example.com');
  assert.match(winner.text, /orders\/order-id/);
  assert.match(winner.text, /winning bid of \$19.99/);
  assert.match(winner.text, /payment instructions/);
});
