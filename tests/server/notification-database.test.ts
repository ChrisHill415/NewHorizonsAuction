import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

let db: PGlite;
const alice = 'a1111111-1111-4111-8111-111111111111';
const bob = 'b2222222-2222-4222-8222-222222222222';
const item = 'd4444444-4444-4444-8444-444444444444';
before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create table public.approved_admins(user_id uuid primary key references auth.users(id));
    create table public.items(id uuid primary key, title text, status text, minimum_bid numeric, bid_increment numeric);
  `);
  for (const file of [
    '20261118120000_auction_bidding.sql', '20261129120000_proxy_bidding.sql',
    '20261130120000_auction_lifecycle_schema.sql', '20261130121000_auction_lifecycle_functions.sql',
    '20261201120000_auction_notification_delivery.sql', '20261201130000_my_bids.sql',
  ]) await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  await db.query(`insert into auth.users values ($1,'alice@example.com'), ($2,'bob@example.com')`, [alice, bob]);
  await db.query(`insert into public.items values ($1,'Grooming Kit','published',19.99,1)`, [item]);
});
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`truncate public.auction_notification_jobs, auction_internal.notification_events,
    auction_internal.results, public.bids, public.bidder_max_bids, public.auction_settings cascade;
    insert into public.auction_settings(starts_at,ends_at) values (now()-interval '1 hour',now()+interval '1 day');`);
});
async function bid(who: string, amount: number) {
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [who]);
  await db.query('select public.place_bid($1,$2)', [item, amount]);
}
async function competingBids() { await bid(alice, 50); await bid(bob, 100); }

test('live proxy leader change queues the previous leader with public price in cents', async () => {
  await bid(alice, 50);
  assert.equal((await db.query('select * from public.auction_notification_jobs')).rows.length, 0);
  await bid(alice, 60); // Raising your own maximum is silent.
  await bid(bob, 100);
  const jobs = await db.query<{ recipient: string; amount: number; item_title: string }>('select * from public.auction_notification_jobs');
  assert.equal(jobs.rows.length, 1);
  assert.equal(jobs.rows[0].recipient, 'alice@example.com');
  assert.equal(Number(jobs.rows[0].amount), 6100); // Public price, never Bob's $100 maximum.
  assert.equal(jobs.rows[0].item_title, 'Grooming Kit');
  await assert.rejects(bid(bob, 100), /previous maximum/);
  assert.equal((await db.query('select * from public.auction_notification_jobs')).rows.length, 1);
});

test('finalizing through the worker creates exactly one winner email with the final public amount', async () => {
  await competingBids();
  await db.exec(`update public.auction_settings set ends_at=now()-interval '1 second'`);
  assert.equal((await db.query<{ closed: boolean }>('select public.auction_finalize_for_notifications() as closed')).rows[0].closed, true);
  assert.equal((await db.query<{ closed: boolean }>('select public.auction_finalize_for_notifications() as closed')).rows[0].closed, false);
  const claimed = await db.query<{ kind: string; recipient: string; amount: number; order_id: null }>('select * from public.auction_claim_notification()');
  assert.equal(claimed.rows.length, 1);
  assert.equal(claimed.rows[0].kind, 'winner');
  assert.equal(claimed.rows[0].recipient, 'bob@example.com');
  assert.equal(Number(claimed.rows[0].amount), 5100);
  assert.equal(claimed.rows[0].order_id, null);
  assert.equal((await db.query('select * from public.auction_claim_notification()')).rows.length, 0);
  assert.equal((await db.query("select * from public.auction_notification_jobs where status='cancelled'")).rows.length, 1);
});

test('notification leases recover abandoned sends and stop outside the safe deduplication window', async () => {
  await competingBids();
  const first = await db.query<{ lock_token: string }>('select * from public.auction_claim_notification()');
  assert.equal((await db.query('select * from public.auction_claim_notification()')).rows.length, 0);
  await db.exec("update public.auction_notification_jobs set locked_at=now()-interval '6 minutes'");
  const retry = await db.query<{ lock_token: string }>('select * from public.auction_claim_notification()');
  assert.notEqual(first.rows[0].lock_token, retry.rows[0].lock_token);
  await db.exec("update public.auction_notification_jobs set locked_at=now()-interval '6 minutes',first_attempt_at=now()-interval '24 hours'");
  assert.equal((await db.query('select * from public.auction_claim_notification()')).rows.length, 0);
  assert.equal((await db.query<{ status: string }>('select status from public.auction_notification_jobs')).rows[0].status, 'review');
});

test('delivery queue failure rolls back the live bid and its event', async () => {
  await bid(alice, 50);
  await db.exec(`create function public.reject_notification() returns trigger language plpgsql as $$
    begin raise exception 'Queue unavailable'; end; $$;
    create trigger reject_notification before insert on public.auction_notification_jobs
    for each row execute function public.reject_notification();`);
  try {
    await assert.rejects(bid(bob, 100), /Queue unavailable/);
    assert.equal((await db.query('select * from public.bids')).rows.length, 1);
    assert.equal((await db.query('select * from auction_internal.notification_events')).rows.length, 0);
    assert.equal((await db.query('select * from public.bidder_max_bids')).rows.length, 1);
  } finally {
    await db.exec('drop trigger reject_notification on public.auction_notification_jobs; drop function public.reject_notification()');
  }
});

test('missing recipient fails delivery without losing the accepted bid', async () => {
  await db.query('update auth.users set email=null where id=$1', [alice]);
  try {
    await competingBids();
    assert.equal((await db.query('select * from public.bids')).rows.length, 2);
    assert.equal((await db.query('select * from public.auction_claim_notification()')).rows.length, 0);
    const result = await db.query<{ status: string; last_error: string }>('select status,last_error from public.auction_notification_jobs');
    assert.equal(result.rows[0].status, 'failed');
    assert.equal(result.rows[0].last_error, 'Recipient email is missing.');
  } finally {
    await db.query('update auth.users set email=$1 where id=$2', ['alice@example.com', alice]);
  }
});

test('six interrupted sends stop for review and unsold items generate no winner email', async () => {
  await competingBids();
  await db.query('select * from public.auction_claim_notification()');
  await db.exec("update public.auction_notification_jobs set attempts=6,locked_at=now()-interval '6 minutes'");
  assert.equal((await db.query('select * from public.auction_claim_notification()')).rows.length, 0);
  assert.equal((await db.query<{ status: string }>('select status from public.auction_notification_jobs')).rows[0].status, 'review');
  await db.exec(`truncate public.auction_notification_jobs,auction_internal.notification_events,
    public.bids,public.bidder_max_bids;
    update public.auction_settings set ends_at=now()-interval '1 second';`);
  await db.query('select public.auction_finalize_for_notifications()');
  assert.equal((await db.query('select * from public.auction_notification_jobs')).rows.length, 0);
});

test('browser roles cannot read emails, claim jobs, or finalize auctions', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    try {
      await assert.rejects(db.query('select * from public.auction_notification_jobs'), /permission denied/);
      await assert.rejects(db.query('select * from public.auction_claim_notification()'), /permission denied/);
      await assert.rejects(db.query('select public.auction_finalize_for_notifications()'), /permission denied/);
    } finally { await db.exec('reset role'); }
  }
  await db.exec('set role service_role');
  try {
    await db.query('select * from public.auction_claim_notification()');
    await db.query('select public.auction_finalize_for_notifications()');
    await assert.rejects(db.query('select * from auction_internal.notification_events'), /permission denied/);
  } finally { await db.exec('reset role'); }
});

async function myBids(who: string) {
  return (await db.query<{ amount: number; current_bid: number; outcome: string; item_id: string }>(
    'select * from public.auction_bidder_items($1)', [who])).rows;
}

test('My Bids includes immediately outbid maxima, deduplicates raises, and keeps amounts in cents', async () => {
  assert.deepEqual(await myBids(alice), []);
  await bid(alice, 100);
  await bid(bob, 50); // The public price row belongs to Alice, not Bob.
  assert.equal((await db.query('select * from public.bids where bidder_id=$1', [bob])).rows.length, 0);
  const losing = await myBids(bob);
  assert.equal(losing.length, 1);
  assert.equal(losing[0].item_id, item);
  assert.equal(Number(losing[0].amount), 5000);
  assert.equal(Number(losing[0].current_bid), 5100);
  assert.equal(losing[0].outcome, 'outbid');
  await bid(alice, 120);
  const leading = await myBids(alice);
  assert.equal(leading.length, 1);
  assert.equal(Number(leading[0].amount), 12000);
  assert.equal(Number(leading[0].current_bid), 5100);
  assert.equal(leading[0].outcome, 'leading');
  assert.ok(!JSON.stringify(losing).includes('12000'));
});

test('My Bids respects tie priority, global closing, finalized winners, and auction cycles', async () => {
  await bid(alice, 50);
  await bid(bob, 50);
  assert.equal((await myBids(alice))[0].outcome, 'leading');
  assert.equal((await myBids(bob))[0].outcome, 'outbid');
  await db.exec("update public.auction_settings set ends_at=now()-interval '1 second'");
  assert.equal((await myBids(alice))[0].outcome, 'closed');
  await db.query('select public.auction_finalize_for_notifications()');
  assert.equal((await myBids(alice))[0].outcome, 'won');
  assert.equal((await myBids(bob))[0].outcome, 'closed');
  await db.query(`update auction_internal.auction_cycles set
    starts_at=now()-interval '1 day', ends_at=now()-interval '1 hour',
    finalized_at=now()-interval '30 minutes', reset_at=now(), reset_by=$1
    where reset_at is null`, [alice]);
  await db.exec('insert into auction_internal.auction_cycles default values');
  assert.deepEqual(await myBids(alice), []);
});

test('My Bids private maxima can only be read through the verified server path', async () => {
  await bid(alice, 50);
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    try {
      await assert.rejects(myBids(alice), /permission denied/);
    } finally { await db.exec('reset role'); }
  }
  await db.exec('set role service_role');
  try { assert.equal((await myBids(alice)).length, 1); }
  finally { await db.exec('reset role'); }
});
