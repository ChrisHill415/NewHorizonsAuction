begin;

create table public.bids (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items (id),
  bidder_id uuid not null references auth.users (id),
  amount numeric not null,
  -- Provisional USD maximum. Change this constraint and v_max_bid together.
  constraint bids_amount_usd_check check (
    amount > 0 and amount <= 1000000 and amount = trunc(amount, 2)
  ),
  created_at timestamptz not null default clock_timestamp()
);

create index bids_item_amount_idx on public.bids (item_id, amount desc);
create index bids_bidder_id_idx on public.bids (bidder_id);

alter table public.bids enable row level security;
revoke all on table public.bids from public, anon, authenticated;

create function public.place_bid(p_item_id uuid, p_amount numeric)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- Provisional USD maximum. Keep in sync with bids_amount_usd_check.
  v_max_bid constant numeric := 1000000;
  v_bidder_id uuid := auth.uid();
  v_item public.items%rowtype;
  v_highest_bid numeric;
  v_required_amount numeric;
  v_bid_id uuid;
begin
  if v_bidder_id is null then
    raise exception 'Sign in to place a bid' using errcode = '42501';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > v_max_bid
      or p_amount <> trunc(p_amount, 2) then
    raise exception 'Bid amount must be positive, in whole cents, and at most $%', v_max_bid
      using errcode = '22023';
  end if;

  -- After waiting for another bidder, the separate price query needs a fresh snapshot.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'place_bid requires READ COMMITTED isolation'
      using errcode = '0A000';
  end if;

  select item.*
    into v_item
    from public.items as item
    where item.id = p_item_id
    for no key update;

  -- Published status is provisional. The team still needs to agree on a closing-time rule.
  if not found or v_item.status is distinct from 'published' then
    raise exception 'Item is unavailable for bidding' using errcode = '22023';
  end if;

  if v_item.minimum_bid is null or v_item.minimum_bid <= 0
      or v_item.minimum_bid > v_max_bid
      or v_item.minimum_bid::numeric <> trunc(v_item.minimum_bid::numeric, 2)
      or v_item.bid_increment is null or v_item.bid_increment <= 0
      or v_item.bid_increment > v_max_bid
      or v_item.bid_increment::numeric <> trunc(v_item.bid_increment::numeric, 2) then
    raise exception 'Item has invalid bid pricing' using errcode = '22023';
  end if;

  select max(bid.amount)
    into v_highest_bid
    from public.bids as bid
    where bid.item_id = p_item_id;

  v_required_amount := coalesce(
    v_highest_bid + v_item.bid_increment::numeric,
    v_item.minimum_bid::numeric
  );

  if v_required_amount > v_max_bid then
    raise exception 'No further bids are possible because the next minimum exceeds $%', v_max_bid
      using errcode = '22023';
  end if;

  if p_amount < v_required_amount then
    raise exception 'Bid must be at least %', v_required_amount
      using errcode = '22023';
  end if;

  insert into public.bids (item_id, bidder_id, amount)
    values (p_item_id, v_bidder_id, p_amount)
    returning id into v_bid_id;

  return v_bid_id;
end;
$$;

revoke all on function public.place_bid(uuid, numeric) from public, anon, authenticated;
grant execute on function public.place_bid(uuid, numeric) to authenticated;

-- One row for a published item, with NULL until the first bid.
-- The catalog can combine this amount with the item's minimum and increment.
create function public.get_bid_price(p_item_id uuid)
returns table (highest_bid numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select (
    select max(bid.amount)
    from public.bids as bid
    where bid.item_id = item.id
  )
  from public.items as item
  where item.id = p_item_id and item.status = 'published';
$$;

revoke all on function public.get_bid_price(uuid) from public, anon, authenticated;
grant execute on function public.get_bid_price(uuid) to anon, authenticated;

commit;
