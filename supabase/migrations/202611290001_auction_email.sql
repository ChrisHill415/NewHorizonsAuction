-- Apply once in Supabase SQL Editor (or with supabase db push).
-- Dedicated table names leave any earlier prototype tables untouched.
begin;

create table public.auction_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.auction_items (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 200),
  description text not null default '' check (length(description) <= 10000),
  image_url text,
  minimum_bid integer not null check (minimum_bid between 100 and 99999999),
  bid_increment integer not null check (bid_increment between 100 and 99999999),
  closes_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft', 'published', 'closed')),
  current_bid integer check (current_bid between 100 and 99999999),
  current_bidder uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.auction_bids (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.auction_items(id),
  bidder_id uuid not null references auth.users(id),
  bidder_name text not null,
  bidder_email text not null,
  amount integer not null check (amount between 100 and 99999999),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (bidder_id, request_id)
);
create index on public.auction_bids(item_id, created_at desc);

create table public.auction_orders (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null unique references public.auction_items(id),
  bidder_id uuid not null references auth.users(id),
  item_title text not null,
  winner_name text not null,
  winner_email text not null,
  amount integer not null,
  status text not null default 'unpaid' check (status in ('unpaid', 'paid')),
  payment_url text,
  payment_instructions text not null default '',
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.auction_email_jobs (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  kind text not null check (kind in ('outbid', 'winner')),
  recipient text not null,
  item_id uuid not null references public.auction_items(id),
  order_id uuid references public.auction_orders(id),
  item_title text not null,
  amount integer not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'failed', 'review', 'cancelled')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  locked_at timestamptz,
  lock_token uuid,
  provider_id text unique,
  delivery_status text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.auction_email_jobs(status, available_at);

create table public.auction_worker_runs (
  name text primary key,
  last_succeeded_at timestamptz not null
);

-- All browser access goes through authenticated API routes. Only the server's
-- service_role can access these tables or invoke privileged transaction functions.
alter table public.auction_admins enable row level security;
alter table public.auction_items enable row level security;
alter table public.auction_bids enable row level security;
alter table public.auction_orders enable row level security;
alter table public.auction_email_jobs enable row level security;
alter table public.auction_worker_runs enable row level security;
revoke all on public.auction_admins, public.auction_items, public.auction_bids,
  public.auction_orders, public.auction_email_jobs, public.auction_worker_runs from anon, authenticated;
grant all on public.auction_admins, public.auction_items, public.auction_bids,
  public.auction_orders, public.auction_email_jobs, public.auction_worker_runs to service_role;

create function public.auction_place_bid(p_item_id uuid, p_bidder_id uuid, p_amount integer, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  item public.auction_items%rowtype;
  prior public.auction_bids%rowtype;
  bid_id uuid := gen_random_uuid();
  previous_email text;
  bidder_email text;
  bidder_name text;
begin
  -- Serialize a bidder's requests as well as each item's requests. This also
  -- prevents reusing a request ID concurrently across different items.
  perform pg_advisory_xact_lock(hashtextextended(p_bidder_id::text, 0));
  select * into item from public.auction_items where id = p_item_id for update;
  if not found then raise exception 'Item not found'; end if;
  select * into prior from public.auction_bids where bidder_id = p_bidder_id and request_id = p_request_id;
  if found then
    if prior.item_id <> p_item_id or prior.amount <> p_amount then raise exception 'Bid request already used'; end if;
    return prior.id;
  end if;
  if not exists (select 1 from auth.users where id = p_bidder_id and email_confirmed_at is not null) then
    raise exception 'Confirm your email before bidding';
  end if;
  if exists (select 1 from public.auction_bids where bidder_id = p_bidder_id and created_at > now() - interval '1 second') then
    raise exception 'Please wait before placing another bid';
  end if;
  if item.status <> 'published' or item.closes_at <= clock_timestamp() then raise exception 'Bidding is closed'; end if;
  if p_amount is null or p_amount < coalesce(item.current_bid::bigint + item.bid_increment, item.minimum_bid)
    or p_amount > 99999999 then raise exception 'Bid is below the next minimum or above the limit'; end if;

  select email, left(coalesce(raw_user_meta_data->>'full_name', email), 200) into bidder_email, bidder_name from auth.users where id = p_bidder_id;
  insert into public.auction_bids(id, item_id, bidder_id, bidder_name, bidder_email, amount, request_id)
    values (bid_id, p_item_id, p_bidder_id, bidder_name, bidder_email, p_amount, p_request_id);
  update public.auction_items set current_bid = p_amount, current_bidder = p_bidder_id where id = p_item_id;
  if item.current_bidder is not null and item.current_bidder <> p_bidder_id then
    select email into previous_email from auth.users where id = item.current_bidder;
    insert into public.auction_email_jobs(event_key, kind, recipient, item_id, item_title, amount)
      values ('outbid/' || bid_id, 'outbid', previous_email, item.id, item.title, p_amount);
  end if;
  return bid_id;
end;
$$;

create function public.auction_close_due()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  item public.auction_items%rowtype;
  order_id uuid;
  winner_email text;
  closed_count integer := 0;
begin
  for item in select * from public.auction_items
    where status = 'published' and closes_at <= clock_timestamp()
    order by closes_at limit 100 for update skip locked
  loop
    update public.auction_items set status = 'closed' where id = item.id;
    if item.current_bidder is not null then
      insert into public.auction_orders(item_id, bidder_id, item_title, winner_name, winner_email, amount)
        select item.id, item.current_bidder, item.title, left(coalesce(raw_user_meta_data->>'full_name', email), 200), email, item.current_bid
          from auth.users where id = item.current_bidder returning id into order_id;
      select email into winner_email from auth.users where id = item.current_bidder;
      insert into public.auction_email_jobs(event_key, kind, recipient, item_id, order_id, item_title, amount)
        values ('winner/' || order_id, 'winner', winner_email, item.id, order_id, item.title, item.current_bid);
    end if;
    closed_count := closed_count + 1;
  end loop;
  return closed_count;
end;
$$;

create function public.auction_save_item(p_id uuid, p_title text, p_description text,
  p_image_url text, p_minimum_bid integer, p_bid_increment integer, p_closes_at timestamptz, p_status text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  item public.auction_items%rowtype;
  saved_id uuid;
begin
  if p_status not in ('draft', 'published') or p_closes_at <= clock_timestamp() then
    raise exception 'Choose draft or published and a future closing time';
  end if;
  if p_id is null then
    insert into public.auction_items(title, description, image_url, minimum_bid, bid_increment, closes_at, status)
      values (p_title, p_description, p_image_url, p_minimum_bid, p_bid_increment, p_closes_at, p_status)
      returning id into saved_id;
  else
    select * into item from public.auction_items where id = p_id for update;
    if not found then raise exception 'Item not found'; end if;
    if item.status = 'closed' or item.current_bid is not null then
      raise exception 'Items with bids or a closed auction cannot be edited';
    end if;
    update public.auction_items set title = p_title, description = p_description,
      image_url = p_image_url, minimum_bid = p_minimum_bid, bid_increment = p_bid_increment,
      closes_at = p_closes_at, status = p_status where id = p_id;
    saved_id := p_id;
  end if;
  return saved_id;
end;
$$;

create function public.auction_claim_email()
returns setof public.auction_email_jobs language plpgsql security definer set search_path = '' as $$
begin
  update public.auction_email_jobs set status = 'cancelled', lock_token = null, last_error = 'No longer needed.'
    where status = 'pending' and (
      (kind = 'outbid' and exists (select 1 from public.auction_items i where i.id = item_id and (i.status = 'closed' or i.closes_at <= now())))
      or (kind = 'winner' and exists (select 1 from public.auction_orders o where o.id = order_id and o.status = 'paid'))
    );
  -- Never automatically replay an ambiguous send after Resend's 24h window.
  update public.auction_email_jobs set status = 'review', lock_token = null,
    last_error = 'Delivery needs review before sending again. Check the Resend delivery record.'
    where status in ('pending', 'processing') and first_attempt_at < now() - interval '23 hours';
  update public.auction_email_jobs set status = 'review', lock_token = null,
    last_error = 'Repeated interrupted sends need delivery review before another attempt.'
    where status = 'processing' and attempts >= 6 and locked_at < now() - interval '5 minutes';
  return query
    update public.auction_email_jobs set status = 'processing', attempts = attempts + 1,
      locked_at = now(), lock_token = gen_random_uuid(), first_attempt_at = coalesce(first_attempt_at, now())
    where id = (select id from public.auction_email_jobs
      where (status = 'pending' and available_at <= now())
        or (status = 'processing' and locked_at < now() - interval '5 minutes')
      order by created_at limit 1 for update skip locked)
    returning *;
end;
$$;

create function public.auction_retry_email(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare job public.auction_email_jobs%rowtype;
begin
  select * into job from public.auction_email_jobs where id = p_id for update;
  if not found or job.status <> 'failed' then raise exception 'Only failed sends can be retried'; end if;
  if job.first_attempt_at < now() - interval '23 hours' then
    update public.auction_email_jobs set status = 'review', last_error = 'Check delivery before sending again.' where id = p_id;
  else
    update public.auction_email_jobs set status = 'pending', attempts = 0, available_at = now(), last_error = null where id = p_id;
  end if;
end;
$$;

-- Explicit resend creates a new event. The UI requires acknowledgement because
-- this intentionally permits another delivery of a previously sent message.
create function public.auction_resend_winner(p_order_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  purchase public.auction_orders%rowtype;
  job_id uuid := gen_random_uuid();
  recipient_email text;
begin
  select * into purchase from public.auction_orders where id = p_order_id for update;
  if not found or purchase.status = 'paid' then raise exception 'Only unpaid orders can receive payment reminders'; end if;
  if exists (select 1 from public.auction_email_jobs where order_id = p_order_id and created_at > now() - interval '5 minutes') then
    raise exception 'Please wait five minutes before sending another reminder';
  end if;
  select email into recipient_email from auth.users where id = purchase.bidder_id;
  insert into public.auction_email_jobs(id, event_key, kind, recipient, item_id, order_id, item_title, amount)
    values (job_id, 'reminder/' || job_id, 'winner', recipient_email, purchase.item_id, purchase.id, purchase.item_title, purchase.amount);
  return job_id;
end;
$$;

revoke all on function public.auction_place_bid(uuid, uuid, integer, uuid), public.auction_close_due(),
  public.auction_save_item(uuid, text, text, text, integer, integer, timestamptz, text),
  public.auction_claim_email(), public.auction_retry_email(uuid), public.auction_resend_winner(uuid) from public, anon, authenticated;
grant execute on function public.auction_place_bid(uuid, uuid, integer, uuid), public.auction_close_due(),
  public.auction_save_item(uuid, text, text, text, integer, integer, timestamptz, text),
  public.auction_claim_email(), public.auction_retry_email(uuid), public.auction_resend_winner(uuid) to service_role;

-- Photo uploads are optional; see supabase/optional/auction-photos.sql.


commit;
