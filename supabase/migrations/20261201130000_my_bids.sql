begin;

-- Read private maxima only through the server, after verifying the bidder's
-- session. Public price rows alone omit bidders immediately beaten by a proxy.
create function public.auction_bidder_items(p_bidder_id uuid)
returns table (
  id uuid,
  item_id uuid,
  item_title text,
  amount numeric,
  current_bid numeric,
  created_at timestamptz,
  outcome text,
  order_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select item.id, item.id, item.title::text,
    maximum.max_amount * 100,
    coalesce(result.final_price, price.amount) * 100,
    maximum.updated_at,
    case
      when result.winning_bidder_id = p_bidder_id then 'won'
      when settings.finalized_at is not null or settings.ends_at <= statement_timestamp() then 'closed'
      when leader.bidder_id = p_bidder_id then 'leading'
      else 'outbid'
    end,
    null::uuid
  from public.bidder_max_bids as maximum
  join public.items as item on item.id = maximum.item_id
  left join public.auction_settings as settings on settings.id = 1
  left join auction_internal.results as result
    on result.auction_id = maximum.auction_id and result.item_id = maximum.item_id
  left join lateral (
    select bid.amount from public.bids as bid
    where bid.auction_id = maximum.auction_id and bid.item_id = maximum.item_id
    order by bid.amount desc limit 1
  ) as price on true
  left join lateral (
    select ranked.bidder_id from public.bidder_max_bids as ranked
    where ranked.auction_id = maximum.auction_id and ranked.item_id = maximum.item_id
    order by ranked.max_amount desc, ranked.priority_order asc limit 1
  ) as leader on true
  where maximum.bidder_id = p_bidder_id
    and maximum.auction_id = auction_internal.current_auction_id()
  order by maximum.updated_at desc, item.id;
$$;

revoke all on function public.auction_bidder_items(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.auction_bidder_items(uuid) to service_role;

commit;
