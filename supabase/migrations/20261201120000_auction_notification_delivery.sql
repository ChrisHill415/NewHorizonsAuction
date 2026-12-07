begin;

-- Delivery for the live items/place_bid lifecycle. The earlier auction_items
-- queue is independent and remains available to its existing organizer tools.
create table public.auction_notification_jobs (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique references auction_internal.notification_events(event_key),
  auction_id uuid not null references auction_internal.auction_cycles(id),
  kind text not null check (kind in ('outbid', 'winner')),
  recipient text not null,
  item_id uuid not null references public.items(id),
  order_id uuid,
  item_title text not null,
  -- Templates use cents; notification_events.public_price uses dollars.
  amount bigint not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'failed', 'review', 'cancelled')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lock_token uuid,
  locked_at timestamptz,
  first_attempt_at timestamptz,
  provider_id text unique,
  delivery_status text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.auction_notification_jobs(status, available_at);
alter table public.auction_notification_jobs enable row level security;
revoke all on public.auction_notification_jobs from public, anon, authenticated, service_role;
grant select, update on public.auction_notification_jobs to service_role;

-- Snapshot the public price, title, and recipient in the event's transaction.
-- Neither private proxy maxima nor browser-supplied recipients enter the queue.
create function auction_internal.enqueue_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.auction_notification_jobs(event_key, auction_id, kind, recipient, item_id, item_title, amount)
  select new.event_key, new.auction_id, new.event_type, coalesce(u.email, ''),
    new.item_id, i.title, (new.public_price * 100)::bigint
  from public.items i join auth.users u on u.id = new.recipient_id
  where i.id = new.item_id;
  return new;
end;
$$;
revoke all on function auction_internal.enqueue_notification() from public, anon, authenticated, service_role;
create trigger enqueue_notification after insert on auction_internal.notification_events
for each row execute function auction_internal.enqueue_notification();

-- Existing events predate delivery. Leave historical events alone so rollout
-- cannot unexpectedly email prior auction participants.
create function public.auction_finalize_for_notifications()
returns boolean language sql security definer set search_path = '' as $$
  select auction_internal.finalize_auction();
$$;

create function public.auction_claim_notification()
returns setof public.auction_notification_jobs
language plpgsql security definer set search_path = '' as $$
begin
  -- Old-cycle/closed outbid notices should never invite another bid.
  update public.auction_notification_jobs j
  set status = 'cancelled', lock_token = null, last_error = 'Bidding has ended.'
  where (j.status = 'pending' or (j.status = 'processing' and j.locked_at < now() - interval '5 minutes'))
    and j.kind = 'outbid' and (
      j.auction_id <> auction_internal.current_auction_id()
      or exists (select 1 from public.auction_settings s where s.id = 1
        and (s.finalized_at is not null or s.ends_at <= now()))
    );
  update public.auction_notification_jobs
  set status = 'failed', lock_token = null, last_error = 'Recipient email is missing.'
  where status = 'pending' and recipient = '';
  -- Resend retains idempotency keys for 24 hours. Stop before that boundary.
  update public.auction_notification_jobs
  set status = 'review', lock_token = null, last_error = 'Check delivery before sending again.'
  where (status = 'pending' or (status = 'processing' and locked_at < now() - interval '5 minutes'))
    and (attempts >= 6 or first_attempt_at < now() - interval '23 hours');
  return query
    update public.auction_notification_jobs
    set status = 'processing', attempts = attempts + 1,
      lock_token = gen_random_uuid(), locked_at = now(),
      first_attempt_at = coalesce(first_attempt_at, now())
    where id = (
      select id from public.auction_notification_jobs
      where (status = 'pending' and available_at <= now())
        or (status = 'processing' and locked_at < now() - interval '5 minutes')
      order by created_at, id for update skip locked limit 1
    ) returning *;
end;
$$;
revoke all on function public.auction_finalize_for_notifications(), public.auction_claim_notification()
from public, anon, authenticated, service_role;
grant execute on function public.auction_finalize_for_notifications(), public.auction_claim_notification() to service_role;

commit;
