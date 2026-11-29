begin;

-- Public timing is safe to read independently of prices and bidder state.
create function public.get_auction_window()
returns table (
  starts_at timestamptz,
  ends_at timestamptz,
  server_now timestamptz,
  phase text,
  finalized_at timestamptz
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
    settings.finalized_at
  from (values (1)) as singleton(id)
  left join public.auction_settings as settings on settings.id = singleton.id;
$$;

revoke all on function public.get_auction_window() from public, anon, authenticated, service_role;
grant execute on function public.get_auction_window() to anon, authenticated;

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

  -- Bids share this lock. The finalizer and schedule edits take an exclusive
  -- row lock. Always acquire the schedule row before an item row.
  select settings.*
  into v_schedule
  from public.auction_settings as settings
  where settings.id = 1
  for share;

  if not found then
    raise exception 'Auction schedule is unavailable' using errcode = 'PT503';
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
  where bid.item_id = p_item_id;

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
  where item_id = p_item_id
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
  where item_id = p_item_id
  order by max_amount desc, priority_order asc
  limit 1;

  -- Store the new private maximum.
  -- A raised maximum receives a new priority order.
  insert into public.bidder_max_bids (
    item_id,
    bidder_id,
    max_amount
  )
  values (
    p_item_id,
    v_bidder_id,
    p_amount
  )
  on conflict (item_id, bidder_id)
  do update set
    max_amount = excluded.max_amount,
    priority_order = excluded.priority_order,
    updated_at = clock_timestamp();

  -- Determine the leading bidder.
  -- Equal maximums favor the first established maximum.
  select bidder_id, max_amount
  into v_winner_id, v_winner_max
  from public.bidder_max_bids
  where item_id = p_item_id
  order by max_amount desc, priority_order asc
  limit 1;

  -- Determine the second-highest maximum.
  select max_amount
  into v_second_max
  from public.bidder_max_bids
  where item_id = p_item_id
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
    item_id,
    bidder_id,
    amount
  )
  values (
    p_item_id,
    v_winner_id,
    v_public_price
  )
  returning id into v_bid_id;

  if v_previous_leader is not null and v_previous_leader <> v_winner_id then
    insert into auction_internal.notification_events (
      event_key, event_type, item_id, recipient_id, public_price
    )
    values ('outbid:' || v_bid_id, 'outbid', p_item_id, v_previous_leader, v_public_price);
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

  -- The schedule lock waited for in-flight bids and prevents further writes
  -- through place_bid. Read the final ranked maxima and recorded prices.
  insert into auction_internal.results (item_id, winning_bidder_id, final_price)
  select item.id, leader.bidder_id, price.amount
  from public.items as item
  left join lateral (
    select maximum.bidder_id
    from public.bidder_max_bids as maximum
    where maximum.item_id = item.id
    order by maximum.max_amount desc, maximum.priority_order asc
    limit 1
  ) as leader on true
  left join lateral (
    select bid.amount
    from public.bids as bid
    where bid.item_id = item.id
    order by bid.amount desc
    limit 1
  ) as price on true
  where item.status = 'published';

  insert into auction_internal.notification_events (
    event_key, event_type, item_id, recipient_id, public_price
  )
  select 'winner:' || item_id, 'winner', item_id, winning_bidder_id, final_price
  from auction_internal.results
  where winning_bidder_id is not null;

  update public.auction_settings set finalized_at = v_now where id = 1;
  return true;
end;
$$;

revoke all on function auction_internal.finalize_auction()
from public, anon, authenticated, service_role;

commit;
