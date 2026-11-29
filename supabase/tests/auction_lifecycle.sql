\set ON_ERROR_STOP on
\ir require_disposable.sql

begin;

create function public.expect_auction_error(command text, expected_code text, expected_message text)
returns void language plpgsql as $$
begin
  execute command;
  raise exception 'Expected error % from %', expected_code, command;
exception when others then
  if sqlstate <> expected_code or sqlerrm <> expected_message then
    raise;
  end if;
end;
$$;

insert into auth.users values
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');
insert into public.items values
  ('00000000-0000-0000-0000-000000000101', 'published', 100, 10),
  ('00000000-0000-0000-0000-000000000102', 'published', 100, 10),
  ('00000000-0000-0000-0000-000000000103', 'published', 100, 10),
  ('00000000-0000-0000-0000-000000000104', 'draft', 100, 10);

do $$
begin
  if auction_internal.finalize_auction() then raise exception 'Finalized with no settings'; end if;
end;
$$;

set local role anon;
do $$
begin
  if not exists (select 1 from public.get_auction_window()
    where phase = 'unconfigured' and starts_at is null and ends_at is null and server_now is not null) then
    raise exception 'Missing settings should be visible as unconfigured';
  end if;
end;
$$;
select public.expect_auction_error(
  $$select public.place_bid('00000000-0000-0000-0000-000000000101', 250)$$,
  '42501', 'permission denied for function place_bid');
reset role;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
set local role authenticated;
select public.expect_auction_error(
  $$select public.place_bid('00000000-0000-0000-0000-000000000101', 250)$$,
  'PT503', 'Auction schedule is unavailable');
reset role;

do $$
declare
  test_window record;
begin
  for test_window in select * from (values
    ('infinity'::timestamptz, 'infinity'::timestamptz),
    ('-infinity'::timestamptz, clock_timestamp()),
    (clock_timestamp() + interval '1 minute', clock_timestamp())
  ) as invalid(starts_at, ends_at) loop
    begin
      insert into public.auction_settings(starts_at, ends_at)
      values (test_window.starts_at, test_window.ends_at);
      raise exception 'Invalid window stored';
    exception when check_violation then null;
    end;
  end loop;
end;
$$;

-- Admin form supplies an absolute instant. ET winter and summer offsets differ.
do $$
begin
  if ('2030-01-02 19:00:00 America/New_York'::timestamptz) <> '2030-01-03T00:00:00Z'
    or ('2030-07-02 19:00:00 America/New_York'::timestamptz) <> '2030-07-02T23:00:00Z' then
    raise exception 'Unexpected Eastern Time offsets';
  end if;
end;
$$;
\echo PASS: Missing settings, invalid settings, Eastern offsets, signed out

insert into public.auction_settings (starts_at, ends_at)
values (clock_timestamp() + interval '30 minutes', clock_timestamp() + interval '1 hour');

do $$
begin
  if auction_internal.finalize_auction() or (select phase from public.get_auction_window()) <> 'upcoming' then
    raise exception 'Unexpected upcoming auction phase';
  end if;
end;
$$;

set local role authenticated;
select public.expect_auction_error(
  $$select public.place_bid('00000000-0000-0000-0000-000000000101', 250)$$,
  'PT409', 'Auction has not started');
reset role;
update public.auction_settings set starts_at = clock_timestamp() - interval '1 hour';

set local role authenticated;
do $$
begin
  if (select phase from public.get_auction_window()) <> 'open' then raise exception 'Auction should be open'; end if;
end;
$$;
select public.expect_auction_error(
  $$select public.place_bid('00000000-0000-0000-0000-000000000101', 99.99)$$,
  '22023', 'Bid must be at least 100');
select public.place_bid('00000000-0000-0000-0000-000000000101', 250);
select public.place_bid('00000000-0000-0000-0000-000000000102', 475);
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002"}';
select public.place_bid('00000000-0000-0000-0000-000000000101', 150);
reset role;

do $$
begin
  if exists (select 1 from auction_internal.notification_events) then
    raise exception 'Initial bid or automatic defense queued an email';
  end if;
end;
$$;

set local role authenticated;
select public.place_bid('00000000-0000-0000-0000-000000000101', 300);
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';
select public.place_bid('00000000-0000-0000-0000-000000000101', 300);
reset role;

do $$
begin
  if auction_internal.finalize_auction() or exists (select 1 from auction_internal.results) then
    raise exception 'Finalized while still open';
  end if;
  if (select count(*) from auction_internal.notification_events) <> 1 or not exists (
    select 1 from auction_internal.notification_events
    where event_type = 'outbid' and public_price = 260
      and recipient_id = '00000000-0000-0000-0000-000000000001'
  ) then
    raise exception 'Expected one outbid event for the previous leader at the price of 260';
  end if;
end;
$$;
\echo PASS: Upcoming, open, minimum bid, counterbid silence and outbid recipient

update public.auction_settings set ends_at = clock_timestamp();
set local role authenticated;
do $$
begin
  if not exists (select 1 from public.get_auction_window()
    where phase = 'closed' and finalized_at is null and ends_at <= server_now) then
    raise exception 'Expected closed phase with no finalized results';
  end if;
end;
$$;
select public.expect_auction_error(
  $$select public.place_bid('00000000-0000-0000-0000-000000000101', 350)$$,
  'PT410', 'Auction is closed');
reset role;

do $$
begin
  if not auction_internal.finalize_auction() then raise exception 'Due auction did not finalize'; end if;
  if auction_internal.finalize_auction() then raise exception 'Repeated close finalized twice'; end if;
  if not exists (select 1 from public.get_auction_window()
    where phase = 'closed' and finalized_at >= ends_at) then
    raise exception 'Finalization marker missing';
  end if;
  if (select count(*) from auction_internal.results) <> 3 or not exists (
    select 1 from auction_internal.results
    where item_id = '00000000-0000-0000-0000-000000000101' and final_price = 300
      and winning_bidder_id = '00000000-0000-0000-0000-000000000002'
  ) or not exists (
    select 1 from auction_internal.results
    where item_id = '00000000-0000-0000-0000-000000000102' and final_price = 100
      and winning_bidder_id = '00000000-0000-0000-0000-000000000001'
  ) or not exists (
    select 1 from auction_internal.results
    where item_id = '00000000-0000-0000-0000-000000000103' and final_price is null
      and winning_bidder_id is null
  ) or exists (
    select 1 from auction_internal.results where item_id = '00000000-0000-0000-0000-000000000104'
  ) then
    raise exception 'Incorrect tie winner, final price, draft or unsold result';
  end if;
  if (select count(*) from auction_internal.notification_events where event_type = 'winner') <> 2 or exists (
    select 1 from auction_internal.notification_events as event
    left join auction_internal.results as result using (auction_id, item_id)
    where event.event_type = 'winner' and (
      event.recipient_id is distinct from result.winning_bidder_id
      or event.public_price is distinct from result.final_price
      or event.event_key <> 'winner:' || event.auction_id || ':' || event.item_id
    )
  ) then
    raise exception 'Duplicate or incorrect winner events';
  end if;
  if (select count(*) from public.bids) <> 5 or (select count(*) from public.bidder_max_bids) <> 3 then
    raise exception 'Rejected or closing requests changed bidding state';
  end if;
end;
$$;
\echo PASS: Closed bid rejected, winner price preserved, unsold and draft handling, idempotent finalization

do $$
declare
  test_role text;
  test_table regclass;
begin
  if (
    select count(*) from pg_proc
    where oid in ('public.place_bid(uuid,numeric)'::regprocedure, 'public.get_bid_price(uuid)'::regprocedure,
                  'public.get_auction_window()'::regprocedure)
      and prosecdef and 'search_path=""' = any(proconfig)
  ) <> 3 then
    raise exception 'Public RPC definer or search_path mismatch';
  end if;
  foreach test_role in array array['anon', 'authenticated', 'service_role'] loop
    if has_schema_privilege(test_role, 'auction_internal', 'USAGE,CREATE')
      or has_function_privilege(test_role, 'auction_internal.finalize_auction()', 'EXECUTE')
      or (test_role <> 'authenticated' and has_function_privilege(test_role, 'public.place_bid(uuid,numeric)', 'EXECUTE')) then
      raise exception 'Excessive RPC or schema grants to %', test_role;
    end if;
    foreach test_table in array array['public.auction_settings', 'auction_internal.results',
      'auction_internal.notification_events']::regclass[] loop
      if has_table_privilege(test_role, test_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or not (select relrowsecurity from pg_class where oid = test_table) then
        raise exception 'Excessive privileges for % on % or missing RLS', test_role, test_table;
      end if;
    end loop;
  end loop;
end;
$$;
\echo PASS: Browser and service API roles cannot modify settings or read results and notifications

rollback;

begin;
insert into public.auction_settings (starts_at, ends_at)
values (clock_timestamp() - interval '1 hour', clock_timestamp() - interval '1 minute');
insert into public.items values ('00000000-0000-0000-0000-000000000101', 'published', 100, 10);
do $$
begin
  if not auction_internal.finalize_auction() then raise exception 'Auction with no bids did not finalize'; end if;
  if (select count(*) from auction_internal.results
      where winning_bidder_id is null and final_price is null) <> 1
    or exists (select 1 from auction_internal.notification_events) then
    raise exception 'Auction with no bids should close without a winner or notifications';
  end if;
end;
$$;
rollback;
\echo PASS: Auction with no bids closes as unsold without notification events
