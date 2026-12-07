\set ON_ERROR_STOP on
\ir auction_fixture.sql
\ir ../migrations/20261118120000_auction_bidding.sql
\ir ../migrations/20261129120000_proxy_bidding.sql
\ir ../migrations/20261130120000_auction_lifecycle_schema.sql
\ir ../migrations/20261130121000_auction_lifecycle_functions.sql
\ir ../migrations/20261206120000_catalog_prices.sql

begin;

create function pg_temp.assert_true(value boolean, description text)
returns void language plpgsql as $$
begin
  if value is not true then raise exception '%', description; end if;
end;
$$;

create function pg_temp.expect_error(command text, expected_code text, expected_message text)
returns void language plpgsql as $$
begin
  execute command;
  raise exception 'Expected error % from %', expected_code, command;
exception when others then
  if sqlstate <> expected_code or sqlerrm <> expected_message then raise; end if;
end;
$$;

\set bidder_a '00000000-0000-0000-0000-000000000401'
\set bidder_b '00000000-0000-0000-0000-000000000402'
\set admin_id '00000000-0000-0000-0000-000000000403'
\set item '00000000-0000-0000-0000-000000000411'
\set hidden_item '00000000-0000-0000-0000-000000000412'
\set empty_item '00000000-0000-0000-0000-000000000413'

set local role anon;
select pg_temp.assert_true(not exists (select from public.get_catalog_prices()),
  'An empty catalog must return no rows');
reset role;

select pg_temp.assert_true(
  not exists (
    select from pg_proc as procedure
    cross join lateral aclexplode(procedure.proacl) as acl
    where procedure.oid = 'public.get_catalog_prices()'::regprocedure
      and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ), 'PUBLIC must have no catalog price execute grant'
);

insert into auth.users values (:'bidder_a'), (:'bidder_b'), (:'admin_id');
insert into public.approved_admins values (:'admin_id');
insert into public.items values
  (:'item', 'published', 100, 10),
  (:'hidden_item', 'published', 300, 25),
  (:'empty_item', 'published', 100, 10);

select jsonb_build_object('sub', :'bidder_a', 'app_metadata', jsonb_build_object('role', 'admin')) as claims_a,
  jsonb_build_object('sub', :'bidder_b') as claims_b,
  jsonb_build_object('sub', :'admin_id') as admin_claims,
  auction_id as first_auction_id
from public.get_auction_window() \gset

select format(
  'select public.reset_auction(%L, clock_timestamp() + interval ''30 minutes'', clock_timestamp() + interval ''1 hour'', ''RESET AUCTION'')',
  :'first_auction_id'
) as reset_command \gset

set local role anon;
select pg_temp.expect_error(:'reset_command', '42501', 'permission denied for function reset_auction');
select pg_temp.assert_true(
  not exists (select from public.get_bid_history(:'item')), 'Empty history expected before any bid'
);
reset role;

set local role service_role;
select pg_temp.expect_error(:'reset_command', '42501', 'permission denied for function reset_auction');
select pg_temp.expect_error(format('select * from public.get_bid_history(%L)', :'item'),
  '42501', 'permission denied for function get_bid_history');
select pg_temp.expect_error('select * from public.get_catalog_prices()',
  '42501', 'permission denied for function get_catalog_prices');
reset role;

set local role authenticated;
set local request.jwt.claims = :'claims_a';
select pg_temp.expect_error(:'reset_command', '42501', 'Approved admin required');
select pg_temp.expect_error(format('insert into public.approved_admins values (%L)', :'bidder_a'),
  '42501', 'permission denied for table approved_admins');
set local request.jwt.claims = '{}';
select pg_temp.expect_error(:'reset_command', '42501', 'Approved admin required');
set local request.jwt.claims = :'admin_claims';
select pg_temp.expect_error(:'reset_command', 'PT503', 'Auction schedule is unavailable');
reset role;

insert into public.auction_settings (starts_at, ends_at)
values (clock_timestamp() + interval '1 hour', clock_timestamp() + interval '2 hours');
set local role authenticated;
select pg_temp.expect_error(:'reset_command', 'PT409', 'Only a finalized auction can be reset');
reset role;
update public.auction_settings set starts_at = clock_timestamp() - interval '1 hour';
set local role authenticated;
select pg_temp.expect_error(:'reset_command', 'PT409', 'Only a finalized auction can be reset');
set local request.jwt.claims = :'claims_a';
select public.place_bid(:'item', 250) as first_bid_id \gset
select created_at as first_price_at from public.get_bid_history(:'item') \gset
select public.place_bid(:'item', 300);
select public.place_bid(:'hidden_item', 600);
set local request.jwt.claims = :'claims_b';
select public.place_bid(:'item', 150);
select public.place_bid(:'item', 500);
reset role;
update public.items set status = 'draft' where id = :'hidden_item';

set local role anon;
select pg_temp.assert_true(
  (select jsonb_object_agg(price.item_id, to_jsonb(price)) from public.get_catalog_prices() as price)
    = jsonb_build_object(
      :'item', jsonb_build_object('item_id', :'item', 'highest_bid', 310),
      :'empty_item', jsonb_build_object('item_id', :'empty_item', 'highest_bid', null)
    ) and (select count(*) = 2 from public.get_catalog_prices()),
  'Anonymous catalog rows must contain only published item IDs and their public prices'
);
select pg_temp.expect_error('select * from public.bids', '42501', 'permission denied for table bids');
select pg_temp.expect_error('select * from public.bidder_max_bids', '42501', 'permission denied for table bidder_max_bids');
select pg_temp.assert_true(
  array(select amount from public.get_bid_history(:'item')) = array[310, 160, 100]::numeric[],
  'History should include only public changes, newest first'
);
select pg_temp.assert_true(
  (select to_jsonb(history) from public.get_bid_history(:'item') as history where amount = 100)
    = jsonb_build_object('amount', 100, 'created_at', :'first_price_at'::timestamptz),
  'A public row must contain only the price and its first timestamp'
);
select pg_temp.assert_true(
  not exists (select from public.get_bid_history(:'hidden_item'))
    and not exists (select from public.get_bid_history(:'empty_item'))
    and not exists (select from public.get_bid_history('00000000-0000-0000-0000-000000000499'))
    and not exists (select from public.get_bid_history(null)),
  'Unpublished, unbid, missing, and null item IDs must yield no public records'
);
reset role;

set local role authenticated;
select pg_temp.assert_true(
  (select count(*) = 2 from public.get_catalog_prices())
    and not exists (
      select from public.get_catalog_prices() as catalog
      left join lateral public.get_bid_price(catalog.item_id) as single on true
      where single.highest_bid is distinct from catalog.highest_bid
    ), 'Signed-in catalog prices must match the individual RPC, including nulls'
);
select pg_temp.assert_true(
  (select jsonb_agg(to_jsonb(history) - 'amount' - 'created_at')
     from public.get_bid_history(:'item') as history) = '[{}, {}, {}]'::jsonb,
  'Signed-in bidders must see only amounts and timestamps'
);
select pg_temp.expect_error('select * from public.bids', '42501', 'permission denied for table bids');
select pg_temp.expect_error('select * from public.bidder_max_bids', '42501', 'permission denied for table bidder_max_bids');
select pg_temp.expect_error('select * from auction_internal.auction_cycles',
  '42501', 'permission denied for schema auction_internal');
reset role;
\echo PASS: Public history deduplicates unchanged prices and hides draft, identity, and maximum data
\echo PASS: Catalog prices match individual prices and expose only published IDs and public prices to API callers

update public.auction_settings set ends_at = clock_timestamp();
set local role authenticated;
set local request.jwt.claims = :'admin_claims';
select pg_temp.expect_error(:'reset_command', 'PT409', 'Only a finalized auction can be reset');
reset role;

select pg_temp.assert_true(auction_internal.finalize_auction(), 'First auction should finalize');
select pg_temp.assert_true(
  (select highest_bid from public.get_catalog_prices() where item_id = :'item') = 310,
  'The active cycle prices must remain visible after finalization'
);
select starts_at as first_start, ends_at as first_end, finalized_at as first_finalized
from public.get_auction_window() \gset

-- Exercise an external payment's references without modeling a payment provider.
create table auction_internal.test_payments (
  auction_id uuid not null,
  item_id uuid not null,
  bid_id uuid not null references public.bids(id),
  amount numeric not null,
  foreign key (auction_id, item_id) references auction_internal.results(auction_id, item_id)
);
insert into auction_internal.test_payments values (:'first_auction_id', :'item', :'first_bid_id', 310);

set local role authenticated;
set local request.jwt.claims = :'claims_a';
select pg_temp.expect_error(:'reset_command', '42501', 'Approved admin required');
set local request.jwt.claims = :'admin_claims';
select pg_temp.expect_error(format('select public.reset_auction(%L, now(), now(), null)', :'first_auction_id'),
  '22023', 'Reset requires confirmation and the current auction ID');
select pg_temp.expect_error('select public.reset_auction(null, now(), now(), ''RESET AUCTION'')',
  '22023', 'Reset requires confirmation and the current auction ID');
select pg_temp.expect_error(format('select public.reset_auction(%L, now(), now() + interval ''1 hour'', ''RESET AUCTION'')',
  :'first_auction_id'), '22023', 'New auction must have a finite future start and later end');
select pg_temp.expect_error(format('select public.reset_auction(%L, now() + interval ''1 hour'', ''infinity'', ''RESET AUCTION'')',
  :'first_auction_id'), '22023', 'New auction must have a finite future start and later end');
select pg_temp.expect_error(format('select public.reset_auction(%L, now() + interval ''1 hour'', now(), ''RESET AUCTION'')',
  :'first_auction_id'), '22023', 'New auction must have a finite future start and later end');
reset role;

create function pg_temp.reject_schedule_update()
returns trigger language plpgsql as $$
begin
  raise exception 'Injected schedule update failure';
end;
$$;
create trigger reject_schedule_update before update on public.auction_settings
for each row execute function pg_temp.reject_schedule_update();
set local role authenticated;
select pg_temp.expect_error(:'reset_command', 'P0001', 'Injected schedule update failure');
reset role;
drop trigger reject_schedule_update on public.auction_settings;
select pg_temp.assert_true(
  (select count(*) = 1 from auction_internal.auction_cycles)
    and exists (select from public.get_auction_window() where auction_id = :'first_auction_id'
      and finalized_at = :'first_finalized'),
  'Error after rotating the cycle must roll back the reset'
);
\echo PASS: Reset requires a signed-in approved admin, confirmation, finalization, and a valid future window

select (clock_timestamp() + interval '30 minutes') as new_start,
  (clock_timestamp() + interval '1 hour') as new_end \gset
set local role authenticated;
select public.reset_auction(:'first_auction_id', :'new_start', :'new_end', 'RESET AUCTION') as second_auction_id \gset
select pg_temp.expect_error(:'reset_command', 'PT409', 'Auction has changed');
set local request.jwt.claims = :'claims_a';
select pg_temp.expect_error(format('select public.place_bid(%L, 200)', :'item'),
  'PT409', 'Auction has not started');
set local role anon;
select pg_temp.assert_true(
  exists (select from public.get_auction_window() where auction_id = :'second_auction_id'
    and phase = 'upcoming' and starts_at = :'new_start' and ends_at = :'new_end' and finalized_at is null)
    and not exists (select from public.get_bid_history(:'item'))
    and exists (select from public.get_bid_price(:'item') where highest_bid is null),
  'Reset must expose only the new schedule and an empty item price and history'
);
select pg_temp.assert_true(
  (select count(*) = 2 and count(highest_bid) = 0 from public.get_catalog_prices()),
  'Reset must retain published listings and clear all archived catalog prices'
);
reset role;

select pg_temp.assert_true(
  exists (select from auction_internal.auction_cycles where id = :'first_auction_id'
    and starts_at = :'first_start' and ends_at = :'first_end' and finalized_at = :'first_finalized'
    and reset_at >= finalized_at and reset_by = :'admin_id')
  and (select count(*) = 3 from auth.users)
  and (select count(*) = 1 from public.approved_admins where user_id = :'admin_id')
  and (select count(*) = 3 from public.items)
  and exists (select from public.items where id = :'hidden_item' and status = 'draft' and bid_increment = 25)
  and (select count(*) = 5 from public.bids where auction_id = :'first_auction_id')
  and (select count(*) = 3 from public.bidder_max_bids where auction_id = :'first_auction_id')
  and (select count(*) = 2 from auction_internal.results where auction_id = :'first_auction_id')
  and (select count(*) = 2 from auction_internal.notification_events where auction_id = :'first_auction_id')
  and exists (select from auction_internal.test_payments where auction_id = :'first_auction_id' and amount = 310),
  'Membership, listings, first cycle records, payment references, and both pending events must survive'
);

-- Advance the test schedule as the database owner to avoid waiting in this test.
update public.auction_settings set starts_at = clock_timestamp() - interval '1 minute';
select pg_temp.assert_true((select phase = 'open' from public.get_auction_window()), 'Second cycle should open');
set local role authenticated;
set local request.jwt.claims = :'claims_b';
select public.place_bid(:'item', 160);
set local request.jwt.claims = :'claims_a';
select public.place_bid(:'item', 200);
select pg_temp.assert_true(
  array(select amount from public.get_bid_history(:'item')) = array[170, 100]::numeric[],
  'Second cycle must start at the original minimum and calculate fresh proxy prices'
);
select pg_temp.assert_true(
  (select highest_bid from public.get_catalog_prices() where item_id = :'item') = 170,
  'Catalog price must reflect new-cycle bids even when the archived price is higher'
);
reset role;
update public.auction_settings set ends_at = clock_timestamp();
select pg_temp.assert_true(auction_internal.finalize_auction(), 'Second cycle should finalize');
select pg_temp.assert_true(not auction_internal.finalize_auction(), 'Second-cycle finalization must be idempotent');

select pg_temp.assert_true(
  exists (select from public.get_auction_window()
    where phase = 'closed' and finalized_at >= ends_at and auction_id = :'second_auction_id')
  and exists (select from auction_internal.results where auction_id = :'second_auction_id'
    and item_id = :'item' and winning_bidder_id = :'bidder_a' and final_price = 170)
  and exists (select from auction_internal.results where auction_id = :'first_auction_id'
    and item_id = :'item' and winning_bidder_id = :'bidder_b' and final_price = 310)
  and (select count(*) = 4 from auction_internal.notification_events)
  and (select count(*) = 2 from auction_internal.notification_events
    where event_type = 'winner' and item_id = :'item')
  and (select count(*) = 1 from auction_internal.test_payments where bid_id = :'first_bid_id' and amount = 310),
  'Both cycles need separate stable results, globally unique winner events, and intact payment links'
);
set local role authenticated;
set local request.jwt.claims = :'admin_claims';
select pg_temp.expect_error(:'reset_command', 'PT409', 'Auction has changed');
reset role;
\echo PASS: Reset archives the first cycle and the second opens, accepts bids, closes, and determines a new winner

rollback;
