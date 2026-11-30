\set ON_ERROR_STOP on
\ir require_disposable.sql

-- Existing legitimate proxy activity survives the lifecycle upgrade.
insert into auth.users values ('00000000-0000-0000-0000-000000000301');
insert into public.items values ('00000000-0000-0000-0000-000000000302', 'published', 100, 10);
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000301"}';
select public.place_bid('00000000-0000-0000-0000-000000000302', 800) as legacy_bid_id \gset
commit;
select set_config('auction_test.legacy_bid_id', :'legacy_bid_id', false);

\ir ../migrations/20261130120000_auction_lifecycle_schema.sql
\ir ../migrations/20261130121000_auction_lifecycle_functions.sql

do $$
begin
  if (select highest_bid from public.get_bid_price('00000000-0000-0000-0000-000000000302')) is distinct from 100
    or (select amount from public.get_bid_history('00000000-0000-0000-0000-000000000302')) is distinct from 100
    or (select max_amount from public.bidder_max_bids where item_id = '00000000-0000-0000-0000-000000000302') is distinct from 800
    or not exists (select from public.bids
      where id = current_setting('auction_test.legacy_bid_id')::uuid
        and auction_id = auction_internal.current_auction_id())
    or (select count(*) from public.bids) <> 1
    or (select count(*) from public.bidder_max_bids) <> 1
    or exists (select 1 from auction_internal.notification_events)
    or exists (select 1 from public.auction_settings) then
    raise exception 'Upgrade changed existing activity or configured a schedule';
  end if;
end;
$$;
\echo PASS: Lifecycle upgrade preserved existing listings, public price and private maximum
