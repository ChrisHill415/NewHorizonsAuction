import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

let db: PGlite;
const alice = 'a1111111-1111-4111-8111-111111111111';
const bob = 'b2222222-2222-4222-8222-222222222222';
const unverified = 'c3333333-3333-4333-8333-333333333333';
const item = 'd4444444-4444-4444-8444-444444444444';

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb default '{}');
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  `);
  await db.exec(await readFile(new URL('../../supabase/migrations/202611290001_auction_email.sql', import.meta.url), 'utf8'));
  await db.query(`insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
    ($1,'alice@example.com',now(),'{"full_name":"Alice Bidder"}'),
    ($2,'bob@example.com',now(),'{"full_name":"Bob Bidder"}'),
    ($3,'unverified@example.com',null,'{}')`, [alice, bob, unverified]);
});
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate public.auction_email_jobs, public.auction_orders, public.auction_bids, public.auction_items cascade');
  await db.query(`insert into public.auction_items(id,title,minimum_bid,bid_increment,closes_at,status)
    values ($1,'Grooming Kit',4000,1000,now()+interval '1 day','published')`, [item]);
});

async function bid(who: string, amount: number, request = randomUUID()) {
  return db.query<{ id: string }>('select public.auction_place_bid($1,$2,$3,$4) as id', [item, who, amount, request]);
}
async function ageBids() { await db.exec("update public.auction_bids set created_at = now() - interval '2 seconds'"); }
async function close() {
  await db.exec("update public.auction_items set closes_at = now() - interval '1 second'");
  return db.query<{ count: number }>('select public.auction_close_due() as count');
}

test('migration denies all direct bidder access and privileged function execution', async () => {
  await db.exec('set role authenticated');
  try {
    await assert.rejects(db.query('select * from public.auction_email_jobs'), /permission denied/);
    await assert.rejects(db.query('select * from public.auction_orders'), /permission denied/);
    await assert.rejects(db.query('select public.auction_close_due()'), /permission denied/);
    await assert.rejects(db.query('select * from public.auction_admins'), /permission denied/);
  } finally { await db.exec('reset role'); }
});

test('accepted bid and outbid event are atomic, and retries do not duplicate bids or jobs', async () => {
  const request = randomUUID();
  const first = await bid(alice, 4000, request);
  const replay = await bid(alice, 4000, request);
  assert.equal(first.rows[0].id, replay.rows[0].id);
  await assert.rejects(bid(alice, 5000, request), /already used/);
  await bid(bob, 5000);
  const jobs = await db.query<{ recipient: string; amount: number; kind: string }>('select * from public.auction_email_jobs');
  assert.equal(jobs.rows.length, 1);
  assert.equal(jobs.rows[0].recipient, 'alice@example.com');
  assert.equal(jobs.rows[0].amount, 5000);
  assert.equal(jobs.rows[0].kind, 'outbid');
  assert.equal((await db.query('select * from public.auction_bids')).rows.length, 2);
});

test('raising your own bid does not send an outbid email', async () => {
  await bid(alice, 4000); await ageBids(); await bid(alice, 5000);
  assert.equal((await db.query('select * from public.auction_email_jobs')).rows.length, 0);
});

test('unverified, too-small, fast repeated, and late bids are rejected without changing the leader', async () => {
  await assert.rejects(bid(unverified, 4000), /Confirm your email/);
  await assert.rejects(bid(alice, 3999), /below the next minimum/);
  await bid(alice, 4000);
  await assert.rejects(bid(alice, 5000), /Please wait/);
  await assert.rejects(bid(bob, 4999), /below the next minimum/);
  await close();
  await assert.rejects(bid(bob, 5000), /Bidding is closed/);
  const rows = await db.query<{ current_bidder: string; current_bid: number }>('select * from public.auction_items');
  assert.equal(rows.rows[0].current_bidder, alice);
  assert.equal(rows.rows[0].current_bid, 4000);
});

test('an email queue insert failure rolls back the bid and leader change', async () => {
  await bid(alice, 4000);
  await db.exec(`create function public.test_reject_email() returns trigger language plpgsql as $$ begin raise exception 'test queue failure'; end $$;
    create trigger reject_email before insert on public.auction_email_jobs for each row execute function public.test_reject_email();`);
  try {
    await assert.rejects(bid(bob, 5000), /test queue failure/);
    assert.equal((await db.query<{ current_bid: number }>('select current_bid from public.auction_items')).rows[0].current_bid, 4000);
    assert.equal((await db.query('select * from public.auction_bids')).rows.length, 1);
  } finally { await db.exec('drop trigger reject_email on public.auction_email_jobs; drop function public.test_reject_email()'); }
});

test('closing creates exactly one winner order and email, and no winner for an unbid item', async () => {
  await bid(alice, 4000); await bid(bob, 5000);
  assert.equal((await close()).rows[0].count, 1);
  assert.equal((await close()).rows[0].count, 0);
  const orders = await db.query<{ amount: number; bidder_id: string; winner_email: string }>('select * from public.auction_orders');
  assert.equal(orders.rows.length, 1); assert.equal(orders.rows[0].amount, 5000);
  assert.equal(orders.rows[0].bidder_id, bob); assert.equal(orders.rows[0].winner_email, 'bob@example.com');
  assert.equal((await db.query("select * from public.auction_email_jobs where kind='winner'")).rows.length, 1);
  await db.query(`insert into public.auction_items(title,minimum_bid,bid_increment,closes_at,status)
    values ('No bids',1000,100,now()-interval '1 minute','published')`);
  await close();
  assert.equal((await db.query('select * from public.auction_orders')).rows.length, 1);
});

test('queue claims have exclusive leases, reclaim abandoned work, and stop ambiguous replays after 23 hours', async () => {
  await bid(alice, 4000); await bid(bob, 5000);
  const first = await db.query<{ id: string; lock_token: string }>('select * from public.auction_claim_email()');
  assert.equal(first.rows.length, 1);
  assert.equal((await db.query('select * from public.auction_claim_email()')).rows.length, 0);
  await db.exec("update public.auction_email_jobs set locked_at = now()-interval '6 minutes'");
  const reclaimed = await db.query<{ lock_token: string }>('select * from public.auction_claim_email()');
  assert.notEqual(reclaimed.rows[0].lock_token, first.rows[0].lock_token);
  await db.exec("update public.auction_email_jobs set first_attempt_at=now()-interval '24 hours', locked_at=now()-interval '6 minutes'");
  assert.equal((await db.query('select * from public.auction_claim_email()')).rows.length, 0);
  assert.equal((await db.query<{ status: string }>('select status from public.auction_email_jobs')).rows[0].status, 'review');
});

test('obsolete outbid jobs and already-paid winner jobs are cancelled before sending', async () => {
  await bid(alice, 4000); await bid(bob, 5000); await close();
  await db.exec("update public.auction_orders set status='paid'");
  assert.equal((await db.query('select * from public.auction_claim_email()')).rows.length, 0);
  const jobs = await db.query<{ status: string }>('select status from public.auction_email_jobs');
  assert.ok(jobs.rows.every(job => job.status === 'cancelled'));
});

test('repeatedly interrupted claims stop for review after six attempts', async () => {
  await bid(alice, 4000); await bid(bob, 5000);
  await db.query('select * from public.auction_claim_email()');
  await db.exec("update public.auction_email_jobs set attempts=6, locked_at=now()-interval '6 minutes'");
  assert.equal((await db.query('select * from public.auction_claim_email()')).rows.length, 0);
  assert.equal((await db.query<{ status: string }>('select status from public.auction_email_jobs')).rows[0].status, 'review');
});

test('editing locks after the first bid and reminders are rate-limited', async () => {
  await bid(alice, 4000);
  await assert.rejects(db.query("select public.auction_save_item($1,'New title','',null,4000,1000,now()+interval '1 day','published')", [item]), /cannot be edited/);
  await close();
  const order = (await db.query<{ id: string }>('select id from public.auction_orders')).rows[0];
  await assert.rejects(db.query('select public.auction_resend_winner($1)', [order.id]), /five minutes/);
  await db.exec("update public.auction_email_jobs set created_at=now()-interval '6 minutes'");
  await db.query('select public.auction_resend_winner($1)', [order.id]);
  assert.equal((await db.query("select * from public.auction_email_jobs where kind='winner'")).rows.length, 2);
});
