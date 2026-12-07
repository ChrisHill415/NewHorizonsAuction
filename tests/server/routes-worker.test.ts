import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { GET as cron } from '../../app/api/cron/auction/route';
import { GET as admin } from '../../app/api/admin/route';
import { GET as orders } from '../../app/api/orders/route';
import { GET as account } from '../../app/api/account/route';
import { GET as bidHistory } from '../../app/api/bids/route';
import { POST as bid } from '../../app/api/items/[id]/bid/route';
import { POST as webhook } from '../../app/api/webhooks/resend/route';
import { runAuctionWorker, runNotificationWorker } from '../../lib/server/worker';
import { POST as processNotifications } from '../../app/api/notifications/process/route';

const userId = 'a1111111-1111-4111-8111-111111111111';
const itemId = 'd4444444-4444-4444-8444-444444444444';
const jobId = 'e5555555-5555-4555-8555-555555555555';
const signatureSecret = Buffer.from('local-webhook-signature-testing-key').toString('base64');
const env = { ...process.env };
const originalFetch = globalThis.fetch;
type Call = { url: URL; init: RequestInit };
let calls: Call[];
let respond: (call: Call) => Response;
const json = (data: unknown, status = 200) => Response.json(data, { status });

beforeEach(() => {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.com', SUPABASE_SERVICE_ROLE_KEY: 'test-server-key',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
    SITE_URL: 'https://auction.example.com', EMAIL_FROM: 'Auction <auction@example.com>', EMAIL_REPLY_TO: 'help@example.com',
    RESEND_API_KEY: 're_test_only', CRON_SECRET: 'test-cron-secret', RESEND_WEBHOOK_SECRET: `whsec_${signatureSecret}`,
    PAYPAL_PAYMENT_URL: '',
  });
  calls = [];
  respond = () => { throw new Error('Unexpected network request'); };
  globalThis.fetch = async (input, options) => {
    const call = { url: new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url), init: options ?? {} };
    calls.push(call); return respond(call);
  };
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
  Object.assign(process.env, env);
});

const userResponse = () => json({ id: userId, aud: 'authenticated', role: 'authenticated', email: 'bidder@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
const authed = (url: string, data?: unknown) => new Request(`https://auction.example.com${url}`, {
  method: data ? 'POST' : 'GET', headers: { Authorization: 'Bearer test-access-token', 'Content-Type': 'application/json' },
  ...(data ? { body: JSON.stringify(data) } : {}),
});

test('cron and organizer APIs reject unauthorized requests before doing work', async () => {
  assert.equal((await cron(new Request('https://auction.example.com/api/cron/auction'))).status, 401);
  assert.equal((await admin(new Request('https://auction.example.com/api/admin'))).status, 401);
  assert.equal((await processNotifications(new Request('https://auction.example.com/api/notifications/process', { method: 'POST' }))).status, 401);
  assert.equal(calls.length, 0);
  respond = call => call.url.pathname.endsWith('/user') ? userResponse() : json(null);
  assert.equal((await admin(authed('/api/admin'))).status, 403);
});

test('authorized cron sends live winner events with the final amount and PayPal template', async () => {
  let claimed = false;
  respond = call => {
    if (call.url.pathname.endsWith('/auction_finalize_for_notifications')) return json(true);
    if (call.url.pathname.endsWith('/auction_claim_notification')) {
      if (claimed) return json([]);
      claimed = true;
      return json([{ id: jobId, event_key: `winner:cycle:${itemId}`, kind: 'winner', recipient: 'winner@example.com', item_id: itemId, order_id: null, item_title: 'Grooming Kit', amount: 5100, attempts: 1, lock_token: 'lease-token' }]);
    }
    if (call.url.hostname === 'api.resend.com') {
      assert.equal(new Headers(call.init.headers).get('idempotency-key'), `winner:cycle:${itemId}`);
      const message = JSON.parse(String(call.init.body));
      assert.equal(message.to, 'winner@example.com');
      assert.match(message.text, /Grooming Kit with a winning bid of \$51.00/);
      assert.match(message.text, /PayPal payment link coming soon/);
      assert.match(message.text, new RegExp(`/items/${itemId}`));
      assert.ok(!message.text.includes('/orders/null'));
      assert.deepEqual(message.tags, [{ name: 'auction_notification', value: jobId }]);
      return json({ id: 'provider-id' });
    }
    assert.equal(call.url.pathname, '/rest/v1/auction_notification_jobs');
    assert.equal(call.url.searchParams.get('lock_token'), 'eq.lease-token');
    assert.equal(JSON.parse(String(call.init.body)).status, 'sent');
    return new Response(null, { status: 204 });
  };
  const result = await cron(new Request('https://auction.example.com/api/cron/auction', { headers: { Authorization: 'Bearer test-cron-secret' } }));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { closed: true, sent: 1, failed: 0 });
});

test('live delivery webhooks update the lifecycle queue', async () => {
  respond = call => {
    assert.equal(call.url.pathname, '/rest/v1/auction_notification_jobs');
    if (call.init.method === 'PATCH') {
      assert.equal(JSON.parse(String(call.init.body)).delivery_status, 'delivered');
      return new Response(null, { status: 204 });
    }
    return json({ id: jobId, delivery_status: 'accepted' });
  };
  assert.equal((await webhook(signedEvent({ type: 'email.delivered', created_at: new Date().toISOString(), data: { email_id: 'provider-id', tags: { auction_notification: jobId } } }))).status, 200);
});

test('live provider rejection retries the durable winner job without exposing provider errors', async () => {
  let claimed = false;
  respond = call => {
    if (call.url.pathname.endsWith('/auction_finalize_for_notifications')) return json(false);
    if (call.url.pathname.endsWith('/auction_claim_notification')) {
      if (claimed) return json([]);
      claimed = true;
      return json([{ id: jobId, event_key: `winner:cycle:${itemId}`, kind: 'winner', recipient: 'winner@example.com', item_id: itemId, order_id: null, item_title: 'Grooming Kit', amount: 5100, attempts: 1, lock_token: 'lease' }]);
    }
    if (call.url.hostname === 'api.resend.com') return json({ name: 'validation_error', message: 'private provider detail' }, 422);
    assert.equal(call.url.pathname, '/rest/v1/auction_notification_jobs');
    assert.equal(call.url.searchParams.get('lock_token'), 'eq.lease');
    const update = JSON.parse(String(call.init.body));
    assert.equal(update.status, 'pending');
    assert.equal(update.lock_token, null);
    assert.ok(Date.parse(update.available_at) > Date.now());
    assert.ok(!update.last_error.includes('private provider detail'));
    return new Response(null, { status: 204 });
  };
  assert.deepEqual(await runNotificationWorker(), { closed: false, sent: 0, failed: 1 });
});

test('finalization errors stop delivery and return a sanitized retryable response', async () => {
  respond = call => {
    assert.equal(call.url.pathname, '/rest/v1/rpc/auction_finalize_for_notifications');
    return json({ message: 'private database detail' }, 400);
  };
  const result = await cron(new Request('https://auction.example.com/api/cron/auction', { headers: { Authorization: 'Bearer test-cron-secret' } }));
  assert.equal(result.status, 503);
  assert.ok(!JSON.stringify(await result.json()).includes('private database detail'));
  assert.equal(calls.length, 1);
});

test('orders are filtered by the verified user, and bidder identity cannot be supplied by a browser', async () => {
  respond = call => {
    if (call.url.pathname.endsWith('/user')) return userResponse();
    if (call.url.pathname.endsWith('/auction_orders')) {
      assert.equal(call.url.searchParams.get('bidder_id'), `eq.${userId}`);
      return json([]);
    }
    if (call.url.pathname.endsWith('/auction_place_bid')) {
      const input = JSON.parse(String(call.init.body));
      assert.equal(input.p_bidder_id, userId);
      assert.equal(input.p_amount, 5000);
      return json(jobId);
    }
    throw new Error('Unexpected request');
  };
  assert.equal((await orders(authed('/api/orders'))).status, 200);
  const result = await bid(authed(`/api/items/${itemId}/bid`, { amount: 5000, bidder_id: 'attacker', requestId: jobId }), { params: Promise.resolve({ id: itemId }) });
  assert.equal(result.status, 200);
});

test('account membership uses the verified user and fails closed when membership cannot be read', async () => {
  let member = false;
  let failed = false;
  respond = call => {
    if (call.url.pathname.endsWith('/user')) return userResponse();
    assert.equal(call.url.pathname, '/rest/v1/auction_admins');
    assert.equal(call.url.searchParams.get('user_id'), `eq.${userId}`);
    return failed ? json({ message: 'unavailable' }, 400) : json(member ? { user_id: userId } : null);
  };
  assert.deepEqual(await (await account(authed('/api/account'))).json(), { isAdmin: false });
  member = true;
  assert.deepEqual(await (await account(authed('/api/account'))).json(), { isAdmin: true });
  failed = true;
  assert.equal((await account(authed('/api/account'))).status, 503);
});

test('bid history uses the live proxy records for the verified bidder', async () => {
  assert.equal((await bidHistory(new Request('https://auction.example.com/api/bids'))).status, 401);
  const bids = [{ id: itemId, item_id: itemId, item_title: 'Grooming Kit', amount: 10000,
    current_bid: 5100, created_at: '2026-01-01T00:00:00Z', outcome: 'leading', order_id: null }];
  respond = call => {
    if (call.url.pathname.endsWith('/user')) return userResponse();
    if (call.url.pathname === '/rest/v1/items') {
      assert.equal(new Headers(call.init.headers).get('apikey'), 'test-publishable-key');
      assert.equal(call.url.searchParams.get('select'), 'id,image_urls');
      assert.equal(call.url.searchParams.get('id'), `in.(${itemId})`);
      return json([{ id: itemId, image_urls: ['https://example.com/grooming-kit.jpg'] }]);
    }
    assert.equal(call.url.pathname, '/rest/v1/rpc/auction_bidder_items');
    assert.deepEqual(JSON.parse(String(call.init.body)), { p_bidder_id: userId });
    return json(bids);
  };
  const response = await bidHistory(authed('/api/bids?bidder_id=another-bidder'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { bids: bids.map(bid => ({ ...bid, image_url: 'https://example.com/grooming-kit.jpg' })) });
});

test('bid history reports database failures instead of an empty history', async () => {
  respond = call => call.url.pathname.endsWith('/user') ? userResponse() : json({ message: 'private database detail' }, 400);
  const response = await bidHistory(authed('/api/bids'));
  assert.equal(response.status, 503);
  assert.ok(!JSON.stringify(await response.json()).includes('private database detail'));
});

test('worker uses the event key for provider deduplication and persists acceptance with the lease token', async () => {
  let claimed = false;
  respond = call => {
    if (call.url.pathname.endsWith('/auction_close_due')) return json(1);
    if (call.url.pathname.endsWith('/auction_claim_email')) {
      if (claimed) return json([]);
      claimed = true;
      return json([{ id: jobId, event_key: `outbid/${jobId}`, kind: 'outbid', recipient: 'previous@example.com', item_id: itemId, order_id: null, item_title: 'Grooming Kit', amount: 5000, attempts: 1, lock_token: 'lease-token' }]);
    }
    if (call.url.hostname === 'api.resend.com') {
      const headers = new Headers(call.init.headers);
      assert.equal(headers.get('idempotency-key'), `outbid/${jobId}`);
      const message = JSON.parse(String(call.init.body));
      assert.equal(message.to, 'previous@example.com');
      assert.match(message.text, new RegExp(`/items/${itemId}`));
      assert.deepEqual(message.tags, [{ name: 'auction_job', value: jobId }]);
      return json({ id: 'provider-id' });
    }
    if (call.url.pathname.endsWith('/auction_email_jobs')) {
      assert.equal(call.url.searchParams.get('lock_token'), 'eq.lease-token');
      const update = JSON.parse(String(call.init.body));
      assert.equal(update.status, 'sent'); assert.equal(update.provider_id, 'provider-id');
      return new Response(null, { status: 204 });
    }
    if (call.url.pathname.endsWith('/auction_worker_runs')) return new Response(null, { status: 201 });
    throw new Error('Unexpected request');
  };
  assert.deepEqual(await runAuctionWorker(), { closed: 1, sent: 1, failed: 0 });
});

test('provider failure schedules retry instead of losing the notification', async () => {
  let claimed = false;
  respond = call => {
    if (call.url.pathname.endsWith('/auction_close_due')) return json(0);
    if (call.url.pathname.endsWith('/auction_claim_email')) {
      if (claimed) return json([]); claimed = true;
      return json([{ id: jobId, event_key: `winner/${jobId}`, kind: 'winner', recipient: 'winner@example.com', item_id: itemId, order_id: jobId, item_title: 'Grooming Kit', amount: 5000, attempts: 1, lock_token: 'lease' }]);
    }
    if (call.url.hostname === 'api.resend.com') return json({ name: 'validation_error', message: 'test rejection' }, 422);
    if (call.url.pathname.endsWith('/auction_email_jobs')) {
      const update = JSON.parse(String(call.init.body));
      assert.equal(update.status, 'pending'); assert.ok(Date.parse(update.available_at) > Date.now());
      assert.equal(update.lock_token, null); return new Response(null, { status: 204 });
    }
    if (call.url.pathname.endsWith('/auction_worker_runs')) return new Response(null, { status: 201 });
    throw new Error('Unexpected request');
  };
  assert.deepEqual(await runAuctionWorker(), { closed: 0, sent: 0, failed: 1 });
});

function signedEvent(data: unknown) {
  const payload = JSON.stringify(data);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const id = 'msg_local_test';
  const signature = createHmac('sha256', Buffer.from(signatureSecret, 'base64')).update(`${id}.${timestamp}.${payload}`).digest('base64');
  return new Request('https://auction.example.com/api/webhooks/resend', { method: 'POST', body: payload, headers: { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` } });
}

test('delivery webhooks require signatures and ignore account emails outside the auction queue', async () => {
  const bad = await webhook(new Request('https://auction.example.com/api/webhooks/resend', { method: 'POST', body: '{}' }));
  assert.equal(bad.status, 400);
  const accountEmail = await webhook(signedEvent({ type: 'email.delivered', created_at: new Date().toISOString(), data: { email_id: 'auth-email' } }));
  assert.equal(accountEmail.status, 200); assert.equal(calls.length, 0);
});

test('signed auction delivery updates are recorded and acceptance races request redelivery', async () => {
  const event = { type: 'email.delivered', created_at: new Date().toISOString(), data: { email_id: 'provider-id', tags: { auction_job: jobId } } };
  respond = call => {
    if (call.init.method === 'PATCH') { assert.equal(JSON.parse(String(call.init.body)).delivery_status, 'delivered'); return new Response(null, { status: 204 }); }
    return json({ id: jobId, delivery_status: 'accepted' });
  };
  assert.equal((await webhook(signedEvent(event))).status, 200);
  respond = () => json(null);
  assert.equal((await webhook(signedEvent(event))).status, 503);
});
