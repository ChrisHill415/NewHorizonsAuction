import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auctionEmail } from '../../lib/email-template';
import { dollarsToCents } from '../../lib/auction';
import { emailSettings } from '../../lib/server/config';

test('money conversion accepts decimal cents without floating point rounding and rejects invalid amounts', () => {
  assert.equal(dollarsToCents('19.99'), 1999);
  assert.equal(dollarsToCents('1.1'), 110);
  for (const value of ['0', '-1', '1.001', '1e4', 'Infinity', '1000000', '']) assert.throws(() => dollarsToCents(value));
});

test('live winner template includes item, final amount and a PayPal placeholder without a broken order link', () => {
  const job = { kind: 'winner' as const, item_title: 'Grooming Kit', amount: 1999, item_id: 'item-id', order_id: null };
  const winner = auctionEmail(job, 'https://auction.example.com');
  assert.equal(winner.subject, 'You won Grooming Kit!');
  assert.match(winner.text, /Grooming Kit with a winning bid of \$19.99/);
  assert.match(winner.text, /PayPal payment link coming soon/);
  assert.match(winner.html, /PayPal payment link coming soon/);
  assert.ok(!winner.html.includes('/orders/null'));
  assert.ok(winner.text.includes('\n\n'));
  const linked = auctionEmail(job, 'https://auction.example.com', 'https://paypal.me/newhorizons');
  assert.match(linked.html, /href="https:\/\/paypal.me\/newhorizons"/);
  assert.match(linked.text, /Pay with PayPal: https:\/\/paypal.me\/newhorizons/);
  const outbid = auctionEmail({ ...job, kind: 'outbid' }, 'https://auction.example.com', 'https://paypal.me/newhorizons');
  assert.equal(outbid.subject, "You've been outbid on Grooming Kit");
  assert.ok(!outbid.text.includes('PayPal'));
});

test('PayPal configuration accepts only secure PayPal destinations', () => {
  const original = { ...process.env };
  try {
    Object.assign(process.env, { EMAIL_FROM: 'auction@example.org', EMAIL_REPLY_TO: 'help@example.org', SITE_URL: 'https://auction.example.org' });
    for (const url of ['https://paypal.me/newhorizons', 'https://www.paypal.com/ncp/payment/example']) {
      process.env.PAYPAL_PAYMENT_URL = url;
      assert.equal(emailSettings().paypalUrl, url);
    }
    for (const url of ['javascript:alert(1)', 'http://paypal.me/test', 'https://paypal.com.example.org/pay', 'https://user@paypal.com/pay']) {
      process.env.PAYPAL_PAYMENT_URL = url;
      assert.throws(() => emailSettings(), /PAYPAL_PAYMENT_URL/);
    }
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in original)) delete process.env[name];
    Object.assign(process.env, original);
  }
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
