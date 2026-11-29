begin;

-- The existing roster is a trust boundary. Preserve its read grants and
-- memberships, and keep grants and revocations on a privileged path.
revoke insert, update, delete, truncate on table public.approved_admins
from public, anon, authenticated;

do $$
begin
  perform admin.user_id = null::uuid from public.approved_admins as admin where false;
  if exists (
    select 1 from pg_roles as role
    where role.rolname in ('anon', 'authenticated') and (
      has_table_privilege(role.oid, 'public.approved_admins', 'DELETE,TRUNCATE')
      or has_any_column_privilege(role.oid, 'public.approved_admins', 'INSERT,UPDATE')
    )
  ) then
    raise exception 'Approved admin roster must prevent API-role writes';
  end if;
end;
$$;

-- Keep existing UUIDs and records. The one current cycle already exists even
-- before the first schedule is configured, so existing bids remain readable.
lock table public.items, public.bids, public.bidder_max_bids in access exclusive mode;

alter table public.bids
  add column auction_id uuid not null default auction_internal.current_auction_id()
    references auction_internal.auction_cycles(id);
alter table public.bids alter column auction_id drop default;

alter table public.bidder_max_bids
  add column auction_id uuid not null default auction_internal.current_auction_id()
    references auction_internal.auction_cycles(id),
  drop constraint bidder_max_bids_pkey,
  add primary key (auction_id, item_id, bidder_id);
alter table public.bidder_max_bids alter column auction_id drop default;

drop index public.bids_item_amount_idx;
create index bids_auction_item_amount_idx on public.bids (auction_id, item_id, amount desc);
drop index public.bidder_max_bids_ranking_idx;
create index bidder_max_bids_ranking_idx
on public.bidder_max_bids (auction_id, item_id, max_amount desc, priority_order asc);

revoke all on table public.bids, public.bidder_max_bids
from public, anon, authenticated, service_role;

-- Public timing is safe to read independently of prices and bidder state.
create function public.get_auction_window()
returns table (
  starts_at timestamptz,
  ends_at timestamptz,
  server_now timestamptz,
  phase text,
  finalized_at timestamptz,
  auction_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    settings.starts_at,
    settings.ends_at,
    statement_timestamp(),
    case
      when settings.id is null then 'unconfigured'
      when settings.finalized_at is not null or statement_timestamp() >= settings.ends_at then 'closed'
      when statement_timestamp() < settings.starts_at then 'upcoming'
      else 'open'
    end,
    settings.finalized_at,
    auction_internal.current_auction_id()
  from (values (1)) as singleton(id)
  left join public.auction_settings as settings on settings.id = singleton.id;
$$;

revoke all on function public.get_auction_window() from public, anon, authenticated, service_role;
grant execute on function public.get_auction_window() to anon, authenticated;

create or replace function public.get_bid_price(p_item_id uuid)
returns table (highest_bid numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select (
    select max(bid.amount)
    from public.bids as bid
    where bid.auction_id = auction_internal.current_auction_id()
      and bid.item_id = item.id
  )
  from public.items as item
  where item.id = p_item_id and item.status = 'published';
$$;

revoke all on function public.get_bid_price(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_bid_price(uuid) to anon, authenticated;

create function public.get_bid_history(p_item_id uuid)
returns table (amount numeric, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  -- Proxy prices never decrease. The earliest record of each price marks
  -- the public change without revealing subsequent unchanged submissions.
  select bid.amount, min(bid.created_at) as created_at
  from public.items as item
  join public.bids as bid on bid.item_id = item.id
  where item.id = p_item_id and item.status = 'published'
    and bid.auction_id = auction_internal.current_auction_id()
  group by bid.amount
  order by created_at desc, bid.amount desc;
$$;

revoke all on function public.get_bid_history(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_bid_history(uuid) to anon, authenticated;

create or replace function public.place_bid(
  p_item_id uuid,
  p_amount numeric
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_max_bid constant numeric := 1000000;

  v_bidder_id uuid := auth.uid();
  v_auction_id uuid;
  v_item public.items%rowtype;
  v_schedule public.auction_settings%rowtype;
  v_now timestamptz;

  v_current_price numeric;
  v_required_amount numeric;
  v_previous_max numeric;
  v_previous_leader uuid;

  v_winner_id uuid;
  v_winner_max numeric;
  v_second_max numeric;
  v_public_price numeric;

  v_bid_id uuid;

begin

  -- Require an authenticated bidder.
  if v_bidder_id is null then
    raise exception 'Sign in to place a bid'
      using errcode = '42501';
  end if;

  -- Validate the submitted maximum.
  if p_amount is null
    or p_amount <= 0
    or p_amount > v_max_bid
    or p_amount <> trunc(p_amount, 2)
  then
    raise exception 'Invalid maximum bid amount'
      using errcode = '22023';
  end if;

  if current_setting('transaction_isolation')
    <> 'read committed'
  then
    raise exception 'place_bid requires READ COMMITTED isolation'
      using errcode = '0A000';
  end if;

  -- Remember the cycle this request observed before waiting on the schedule.
  v_auction_id := auction_internal.current_auction_id();

  -- Bids share this lock. The finalizer, reset, and schedule edits exclude
  -- bids. Always acquire the schedule row before an item row.
  select settings.*
  into v_schedule
  from public.auction_settings as settings
  where settings.id = 1
  for share;

  if not found then
    raise exception 'Auction schedule is unavailable' using errcode = 'PT503';
  end if;

  if v_auction_id is distinct from auction_internal.current_auction_id() then
    raise exception 'Auction has changed' using errcode = 'PT409';
  end if;

  -- Serialize bidding requests for this item.
  select item.*
  into v_item
  from public.items as item
  where item.id = p_item_id
  for no key update;

  if not found
    or v_item.status is distinct from 'published'
  then
    raise exception 'Item is unavailable for bidding'
      using errcode = '22023';
  end if;

  -- Use wall-clock time after waiting, including behind another bidder.
  v_now := clock_timestamp();
  if v_schedule.finalized_at is not null or v_now >= v_schedule.ends_at then
    raise exception 'Auction is closed' using errcode = 'PT410';
  end if;
  if v_now < v_schedule.starts_at then
    raise exception 'Auction has not started' using errcode = 'PT409';
  end if;

  -- Validate item pricing.
  if v_item.minimum_bid is null
    or v_item.minimum_bid <= 0
    or v_item.minimum_bid > v_max_bid
    or v_item.minimum_bid <> trunc(v_item.minimum_bid::numeric, 2)
    or v_item.bid_increment is null
    or v_item.bid_increment <= 0
    or v_item.bid_increment > v_max_bid
    or v_item.bid_increment <> trunc(v_item.bid_increment::numeric, 2)
  then
    raise exception 'Item has invalid bid pricing'
      using errcode = '22023';
  end if;

  -- Retrieve the current public price.
  select max(bid.amount)
  into v_current_price
  from public.bids as bid
  where bid.auction_id = v_auction_id and bid.item_id = p_item_id;

  -- Determine the minimum acceptable new maximum.
  v_required_amount := coalesce(
    v_current_price + v_item.bid_increment,
    v_item.minimum_bid
  );

  if p_amount < v_required_amount then
    raise exception 'Bid must be at least %', v_required_amount
      using errcode = '22023';
  end if;

  -- Retrieve this bidder's previous private maximum.
  select max_amount
  into v_previous_max
  from public.bidder_max_bids
  where auction_id = v_auction_id and item_id = p_item_id
    and bidder_id = v_bidder_id;

  -- Maximum bids may only increase.
  if v_previous_max is not null
    and p_amount <= v_previous_max
  then
    raise exception 'New maximum must exceed your previous maximum'
      using errcode = '22023';
  end if;

  select bidder_id
  into v_previous_leader
  from public.bidder_max_bids
  where auction_id = v_auction_id and item_id = p_item_id
  order by max_amount desc, priority_order asc
  limit 1;

  -- Store the new private maximum.
  -- A raised maximum receives a new priority order.
  insert into public.bidder_max_bids (
    auction_id,
    item_id,
    bidder_id,
    max_amount
  )
  values (
    v_auction_id,
    p_item_id,
    v_bidder_id,
    p_amount
  )
  on conflict (auction_id, item_id, bidder_id)
  do update set
    max_amount = excluded.max_amount,
    priority_order = excluded.priority_order,
    updated_at = clock_timestamp();

  -- Determine the leading bidder.
  -- Equal maximums favor the first established maximum.
  select bidder_id, max_amount
  into v_winner_id, v_winner_max
  from public.bidder_max_bids
  where auction_id = v_auction_id and item_id = p_item_id
  order by max_amount desc, priority_order asc
  limit 1;

  -- Determine the second-highest maximum.
  select max_amount
  into v_second_max
  from public.bidder_max_bids
  where auction_id = v_auction_id and item_id = p_item_id
    and bidder_id <> v_winner_id
  order by max_amount desc, priority_order asc
  limit 1;

  -- Calculate the public auction price.
  if v_second_max is null then
    v_public_price := v_item.minimum_bid;
  else
    v_public_price := least(
      v_winner_max,
      v_second_max + v_item.bid_increment
    );
  end if;

  -- Do not allow the public price to decrease.
  v_public_price := greatest(
    v_public_price,
    coalesce(v_current_price, v_item.minimum_bid)
  );

  if v_public_price > v_winner_max then
    raise exception 'Calculated price exceeds winning maximum'
      using errcode = '22023';
  end if;

  -- Record the resulting public price and leading bidder.
  insert into public.bids (
    auction_id,
    item_id,
    bidder_id,
    amount
  )
  values (
    v_auction_id,
    p_item_id,
    v_winner_id,
    v_public_price
  )
  returning id into v_bid_id;

  if v_previous_leader is not null and v_previous_leader <> v_winner_id then
    insert into auction_internal.notification_events (
      event_key, event_type, auction_id, item_id, recipient_id, public_price
    )
    values ('outbid:' || v_bid_id, 'outbid', v_auction_id, p_item_id, v_previous_leader, v_public_price);
  end if;

  -- A write can also wait (for example on a foreign-key lock). Undo the
  -- whole bid, including its notification event, if it reached the deadline.
  if clock_timestamp() >= v_schedule.ends_at then
    raise exception 'Auction is closed' using errcode = 'PT410';
  end if;

  return v_bid_id;

end;
$$;

revoke all on function public.place_bid(uuid, numeric)
from public, anon, authenticated, service_role;
grant execute on function public.place_bid(uuid, numeric) to authenticated;

-- Invoked by the scheduled SQL job as the table owner. A successful close
-- writes results and winner events together. Other invocations return false.
create function auction_internal.finalize_auction()
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_auction_id uuid;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'finalize_auction requires READ COMMITTED isolation'
      using errcode = '0A000';
  end if;

  perform 1
  from public.auction_settings as settings
  where settings.id = 1
    and settings.finalized_at is null
    and settings.ends_at <= clock_timestamp()
  for no key update;

  if not found then
    return false;
  end if;

  v_now := clock_timestamp();
  v_auction_id := auction_internal.current_auction_id();

  -- The schedule lock waited for in-flight bids and prevents further writes
  -- through place_bid. Read the final ranked maxima and recorded prices.
  insert into auction_internal.results (auction_id, item_id, winning_bidder_id, final_price)
  select v_auction_id, item.id, leader.bidder_id, price.amount
  from public.items as item
  left join lateral (
    select maximum.bidder_id
    from public.bidder_max_bids as maximum
    where maximum.auction_id = v_auction_id and maximum.item_id = item.id
    order by maximum.max_amount desc, maximum.priority_order asc
    limit 1
  ) as leader on true
  left join lateral (
    select bid.amount
    from public.bids as bid
    where bid.auction_id = v_auction_id and bid.item_id = item.id
    order by bid.amount desc
    limit 1
  ) as price on true
  where item.status = 'published';

  insert into auction_internal.notification_events (
    event_key, event_type, auction_id, item_id, recipient_id, public_price
  )
  select 'winner:' || auction_id || ':' || item_id, 'winner',
    auction_id, item_id, winning_bidder_id, final_price
  from auction_internal.results
  where auction_id = v_auction_id and winning_bidder_id is not null;

  update public.auction_settings set finalized_at = v_now where id = 1;
  return true;
end;
$$;

revoke all on function auction_internal.finalize_auction()
from public, anon, authenticated, service_role;

-- Return the new cycle ID. The expected ID binds confirmation to the
-- finalized cycle the admin reviewed, including after a lost response.
create function public.reset_auction(
  p_expected_auction_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_confirmation text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := auth.uid();
  v_schedule public.auction_settings%rowtype;
  v_auction_id uuid;
  v_next_auction_id uuid;
begin
  -- Use the actual roster and hold membership through commit.
  perform 1 from public.approved_admins as admin
  where admin.user_id = v_admin_id
  for share;
  if not found then
    raise exception 'Approved admin required' using errcode = '42501';
  end if;

  if p_confirmation is distinct from 'RESET AUCTION' or p_expected_auction_id is null then
    raise exception 'Reset requires confirmation and the current auction ID' using errcode = '22023';
  end if;

  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'reset_auction requires READ COMMITTED isolation' using errcode = '0A000';
  end if;

  select settings.* into v_schedule
  from public.auction_settings as settings where settings.id = 1
  for no key update;
  if not found then
    raise exception 'Auction schedule is unavailable' using errcode = 'PT503';
  end if;

  v_auction_id := auction_internal.current_auction_id();
  if v_auction_id is distinct from p_expected_auction_id then
    raise exception 'Auction has changed' using errcode = 'PT409';
  end if;
  if v_schedule.finalized_at is null or v_schedule.ends_at > clock_timestamp() then
    raise exception 'Only a finalized auction can be reset' using errcode = 'PT409';
  end if;
  if p_starts_at is null or p_ends_at is null
    or not isfinite(p_starts_at) or not isfinite(p_ends_at)
    or p_starts_at <= clock_timestamp() or p_ends_at <= p_starts_at then
    raise exception 'New auction must have a finite future start and later end' using errcode = '22023';
  end if;

  -- All child rows keep their original IDs and cycle. Moving the live pointer
  -- archives them together without modifying results, payments, or the outbox.
  update auction_internal.auction_cycles
  set starts_at = v_schedule.starts_at, ends_at = v_schedule.ends_at,
    finalized_at = v_schedule.finalized_at, reset_at = clock_timestamp(), reset_by = v_admin_id
  where id = v_auction_id;

  insert into auction_internal.auction_cycles default values returning id into v_next_auction_id;
  update public.auction_settings
  set starts_at = p_starts_at, ends_at = p_ends_at, finalized_at = null
  where id = 1;

  if p_starts_at <= clock_timestamp() then
    raise exception 'New auction must have a finite future start and later end' using errcode = '22023';
  end if;

  return v_next_auction_id;
end;
$$;

revoke all on function public.reset_auction(uuid, timestamptz, timestamptz, text)
from public, anon, authenticated, service_role;
grant execute on function public.reset_auction(uuid, timestamptz, timestamptz, text) to authenticated;

commit;
