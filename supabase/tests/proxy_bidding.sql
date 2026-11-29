
\set ON_ERROR_STOP on

-- LOCAL TESTING ONLY.
-- Run in an empty, disposable PostgreSQL database.

-- 1. Simulate Supabase authentication.

\ir auction_fixture.sql

-- 2. Apply both bidding migrations.

\ir ../migrations/20261118120000_auction_bidding.sql
\ir ../migrations/20261129120000_proxy_bidding.sql

\if :{?with_lifecycle}
\ir ../migrations/20261130120000_auction_lifecycle_schema.sql
\ir ../migrations/20261130121000_auction_lifecycle_functions.sql
\endif

begin;

\if :{?with_lifecycle}
insert into public.auction_settings (starts_at, ends_at)
values (clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 hour');
\endif

-- 3. Create fake bidders and auction items.

insert into auth.users (id)
values
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');

insert into public.items
values
  ('00000000-0000-0000-0000-000000000101',
   'published', 100, 10),
  ('00000000-0000-0000-0000-000000000102',
   'draft', 100, 10),
  ('00000000-0000-0000-0000-000000000103',
   'published', 1000000, 10),
  ('00000000-0000-0000-0000-000000000104',
   'published', null, 10);

-- Helper function to verify public price and leader.

create function public.assert_bid_state(
  p_item uuid,
  p_price numeric,
  p_winner uuid
)
returns void
language plpgsql
as $$
declare
  actual_price numeric;
  actual_winner uuid;
begin
  select highest_bid
  into actual_price
  from public.get_bid_price(p_item);

  select bidder_id
  into actual_winner
  from public.bidder_max_bids
  where item_id = p_item
  order by max_amount desc, priority_order asc
  limit 1;

  if actual_price is distinct from p_price then
    raise exception
      'FAIL: Expected price %, received %',
      p_price, actual_price;
  end if;

  if actual_winner is distinct from p_winner then
    raise exception
      'FAIL: Expected winner %, received %',
      p_winner, actual_winner;
  end if;
end;
$$;

-- TEST 1: First maximum bid.

set local request.jwt.claims =
'{"sub":"00000000-0000-0000-0000-000000000001"}';

set local role authenticated;

select public.place_bid(
  '00000000-0000-0000-0000-000000000101',
  250
);

reset role;

select public.assert_bid_state(
  '00000000-0000-0000-0000-000000000101',
  100,
  '00000000-0000-0000-0000-000000000001'
);

\echo PASS: First maximum bid

-- TEST 2: Automatic counterbidding.

set local request.jwt.claims =
'{"sub":"00000000-0000-0000-0000-000000000002"}';

set local role authenticated;

select public.place_bid(
  '00000000-0000-0000-0000-000000000101',
  150
);

reset role;

select public.assert_bid_state(
  '00000000-0000-0000-0000-000000000101',
  160,
  '00000000-0000-0000-0000-000000000001'
);

\echo PASS: Automatic counterbidding

-- TEST 3: Higher maximum changes leader.

set local role authenticated;

select public.place_bid(
  '00000000-0000-0000-0000-000000000101',
  300
);

reset role;

select public.assert_bid_state(
  '00000000-0000-0000-0000-000000000101',
  260,
  '00000000-0000-0000-0000-000000000002'
);

\echo PASS: Higher maximum changes leader

-- TEST 4: Equal maximum favors earlier bidder.

set local request.jwt.claims =
'{"sub":"00000000-0000-0000-0000-000000000001"}';

set local role authenticated;

select public.place_bid(
  '00000000-0000-0000-0000-000000000101',
  300
);

reset role;

select public.assert_bid_state(
  '00000000-0000-0000-0000-000000000101',
  300,
  '00000000-0000-0000-0000-000000000002'
);

\echo PASS: Equal maximum priority

-- TEST 5: Increasing an existing maximum.

set local role authenticated;

select public.place_bid(
  '00000000-0000-0000-0000-000000000101',
  350
);

reset role;

select public.assert_bid_state(
  '00000000-0000-0000-0000-000000000101',
  310,
  '00000000-0000-0000-0000-000000000001'
);

\echo PASS: Increasing existing maximum

-- TEST 6: Reject insufficient bids.

set local role authenticated;

do $$
begin
  begin
    perform public.place_bid(
      '00000000-0000-0000-0000-000000000101',
      315
    );

    raise exception 'FAIL: Insufficient bid accepted';

  exception
    when invalid_parameter_value then
      if sqlerrm not like 'Bid must be at least%' then
        raise;
      end if;
  end;
end;
$$;

\echo PASS: Insufficient bid rejected

-- TEST 7: Reject decreasing maximum.

do $$
begin
  begin
    perform public.place_bid(
      '00000000-0000-0000-0000-000000000101',
      340
    );

    raise exception 'FAIL: Decreasing maximum accepted';

  exception
    when invalid_parameter_value then
      if sqlerrm not like
        'New maximum must exceed%' then
        raise;
      end if;
  end;
end;
$$;

\echo PASS: Decreasing maximum rejected

-- TEST 8: Reject invalid amounts.

do $$
declare
  invalid_amount numeric;
begin
  foreach invalid_amount in array array[
    null::numeric,
    -1::numeric,
    0::numeric,
    350.001::numeric,
    1000000.01::numeric,
    'NaN'::numeric,
    'Infinity'::numeric,
    '-Infinity'::numeric
  ]
  loop
    begin
      perform public.place_bid(
        '00000000-0000-0000-0000-000000000101',
        invalid_amount
      );

      raise exception
        'FAIL: Invalid amount accepted: %',
        invalid_amount;

    exception
      when invalid_parameter_value then
        if sqlerrm <> 'Invalid maximum bid amount' then
          raise;
        end if;
    end;
  end loop;
end;
$$;

\echo PASS: Invalid amounts rejected

-- TEST 9: Reject bids on draft items.

do $$
begin
  begin
    perform public.place_bid(
      '00000000-0000-0000-0000-000000000102',
      200
    );

    raise exception 'FAIL: Draft item accepted bid';

  exception
    when invalid_parameter_value then
      if sqlerrm <> 'Item is unavailable for bidding' then
        raise;
      end if;
  end;
end;
$$;

\echo PASS: Draft item rejected

-- TEST 10: Reject invalid item pricing.

do $$
begin
  begin
    perform public.place_bid(
      '00000000-0000-0000-0000-000000000104',
      200
    );

    raise exception 'FAIL: Invalid item pricing accepted';

  exception
    when invalid_parameter_value then
      if sqlerrm <> 'Item has invalid bid pricing' then
        raise;
      end if;
  end;
end;
$$;

\echo PASS: Invalid item pricing rejected

-- TEST 11: Maximum allowed bid.

select public.place_bid(
  '00000000-0000-0000-0000-000000000103',
  1000000
);

reset role;

select public.assert_bid_state(
  '00000000-0000-0000-0000-000000000103',
  1000000,
  '00000000-0000-0000-0000-000000000001'
);

\echo PASS: Maximum allowed bid

-- TEST 12: Private maximums cannot be read or modified.

do $$
declare
  test_role text;
  test_privilege text;
begin
  foreach test_role in array array[
    'anon', 'authenticated'
  ]
  loop
    foreach test_privilege in array array[
      'SELECT', 'INSERT', 'UPDATE',
      'DELETE', 'TRUNCATE'
    ]
    loop
      if has_table_privilege(
        test_role,
        'public.bidder_max_bids',
        test_privilege
      ) then
        raise exception
          'FAIL: % has % access',
          test_role, test_privilege;
      end if;
    end loop;
  end loop;

  if not (
    select relrowsecurity
    from pg_class
    where oid = 'public.bidder_max_bids'::regclass
  ) then
    raise exception 'FAIL: RLS not enabled';
  end if;
end;
$$;

\echo PASS: Private maximum bid permissions and RLS

-- TEST 13: Anonymous users cannot bid.

set local request.jwt.claims = '{}';
set local role anon;

do $$
begin
  begin
    perform public.place_bid(
      '00000000-0000-0000-0000-000000000101',
      500
    );

    raise exception 'FAIL: Anonymous bid accepted';

  exception
    when insufficient_privilege then
      null;
  end;
end;
$$;

reset role;

\echo PASS: Anonymous bid rejected

-- TEST 14: Missing authenticated user rejected.

set local role authenticated;

do $$
begin
  begin
    perform public.place_bid(
      '00000000-0000-0000-0000-000000000101',
      500
    );

    raise exception 'FAIL: Missing user accepted';

  exception
    when insufficient_privilege then
      if sqlerrm <> 'Sign in to place a bid' then
        raise;
      end if;
  end;
end;
$$;

reset role;

\echo PASS: Missing authenticated user rejected

-- TEST 15: Rejected bids did not change auction state.

select public.assert_bid_state(
  '00000000-0000-0000-0000-000000000101',
  310,
  '00000000-0000-0000-0000-000000000001'
);

do $$
begin
  if (
    select count(*)
    from public.bids
    where item_id =
      '00000000-0000-0000-0000-000000000101'
  ) <> 5 then
    raise exception 'FAIL: Unexpected public bid count';
  end if;

  if (
    select count(*)
    from public.bidder_max_bids
    where item_id =
      '00000000-0000-0000-0000-000000000101'
  ) <> 2 then
    raise exception 'FAIL: Unexpected private maximum count';
  end if;
end;
$$;

\echo PASS: Auction state remains consistent

-- Remove all temporary test data.
rollback;

\echo ========================================
\echo ALL 15 PROXY BIDDING TESTS PASSED
\echo ========================================
