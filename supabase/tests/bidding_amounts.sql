\set ON_ERROR_STOP on

\ir auction_fixture.sql

\ir ../migrations/20261118120000_auction_bidding.sql

begin;
insert into auth.users values ('00000000-0000-0000-0000-000000000001');
insert into public.items values ('00000000-0000-0000-0000-000000000002', 'published', 0.01, 0.01);
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001"}';

-- Verify storage rejects invalid amounts independently of the RPC.
do $$
declare
  v_amount numeric;
begin
  foreach v_amount in array array[null, -1, 0, 0.001, 1000000.01, 'NaN', 'Infinity', '-Infinity']::numeric[] loop
    begin
      insert into public.bids (item_id, bidder_id, amount)
      values ('00000000-0000-0000-0000-000000000002', auth.uid(), v_amount);
      raise exception 'Table accepted invalid amount %', v_amount;
    exception when check_violation or not_null_violation then
      null;
    end;
  end loop;
end;
$$;

set local role authenticated;
do $$
declare
  v_item constant uuid := '00000000-0000-0000-0000-000000000002';
  v_amount numeric;
begin
  foreach v_amount in array array[null, -1, 0, 0.001, 1000000.01, 'NaN', 'Infinity', '-Infinity']::numeric[] loop
    begin
      perform public.place_bid(v_item, v_amount);
      raise exception 'RPC accepted invalid amount %', v_amount;
    exception when invalid_parameter_value then
      if sqlerrm not like 'Bid amount must be positive,%' then
        raise;
      end if;
    end;
  end loop;

  perform public.place_bid(v_item, 0.010);
  perform public.place_bid(v_item, 999999.99);
  perform public.place_bid(v_item, 1000000.00);
  if (select highest_bid from public.get_bid_price(v_item)) is distinct from 1000000 then
    raise exception 'Highest bid should equal the cap';
  end if;

  begin
    perform public.place_bid(v_item, 1000000);
    raise exception 'RPC accepted a bid after the next minimum exceeded the cap';
  exception when invalid_parameter_value then
    if sqlerrm not like 'No further bids are possible%' then
      raise;
    end if;
  end;

  begin
    insert into public.bids (item_id, bidder_id, amount)
    values (v_item, '00000000-0000-0000-0000-000000000001', 1);
    raise exception 'Authenticated role inserted directly into bids';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
reset role;

do $$
declare
  v_item constant uuid := '00000000-0000-0000-0000-000000000002';
  v_price numeric;
begin
  foreach v_price in array array[null, -1, 0, 0.001, 1000000.01, 'NaN', 'Infinity', '-Infinity']::numeric[] loop
    update public.items set minimum_bid = v_price, bid_increment = 0.01 where id = v_item;
    begin
      perform public.place_bid(v_item, 1000000);
      raise exception 'RPC accepted invalid minimum %', v_price;
    exception when invalid_parameter_value then
      if sqlerrm <> 'Item has invalid bid pricing' then
        raise;
      end if;
    end;

    update public.items set minimum_bid = 0.01, bid_increment = v_price where id = v_item;
    begin
      perform public.place_bid(v_item, 1000000);
      raise exception 'RPC accepted invalid increment %', v_price;
    exception when invalid_parameter_value then
      if sqlerrm <> 'Item has invalid bid pricing' then
        raise;
      end if;
    end;
  end loop;
end;
$$;
rollback;
