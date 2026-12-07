begin;

-- Match get_bid_price's public price and reuse bids_auction_item_amount_idx.
create function public.get_catalog_prices()
returns table (item_id uuid, highest_bid numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select item.id, (
    select max(bid.amount)
    from public.bids as bid
    where bid.auction_id = (select auction_internal.current_auction_id())
      and bid.item_id = item.id
  )
  from public.items as item
  where item.status = 'published';
$$;

revoke all on function public.get_catalog_prices() from public, anon, authenticated, service_role;
grant execute on function public.get_catalog_prices() to anon, authenticated;

commit;
