
#!/bin/bash

set -euo pipefail

# LOCAL TESTING ONLY
# Connect exclusively to a disposable cluster provisioned by run_local_tests.sh.
SOCKET=${1:?Run via supabase/tests/run_local_tests.sh}
[[ "$(dirname -- "$SOCKET")" = /tmp && "$(basename -- "$SOCKET")" = newhorizons-auction.* \
  && -f "$SOCKET/auction-test-cluster" && -S "$SOCKET/.s.PGSQL.55432" ]]
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSWORD PGPASSFILE

DB=(
  psql -X
  -h "$SOCKET"
  -p 55432
  -U auction_test
  -d auction_proxy
  -P pager=off
  -v ON_ERROR_STOP=1
)

ITEM="00000000-0000-0000-0000-000000000201"
A="00000000-0000-0000-0000-000000000011"
B="00000000-0000-0000-0000-000000000012"

LOG_DIR=$(mktemp -d)

cleanup() {
  "${DB[@]}" <<SQL
delete from public.bids
where item_id = '$ITEM';

delete from public.bidder_max_bids
where item_id = '$ITEM';

delete from public.items
where id = '$ITEM';

delete from auth.users
where id in ('$A', '$B');
SQL
  rm -rf "$LOG_DIR"
}

echo "Preparing concurrency test..."

"${DB[@]}" <<SQL
begin;

insert into auth.users (id)
values ('$A'), ('$B');

insert into public.items
values ('$ITEM', 'published', 100, 10);

commit;
SQL

trap cleanup EXIT

echo "Submitting two competing maximum bids..."

# Bidder A submits $250 and holds the transaction
# open briefly so bidder B must wait for the lock.

"${DB[@]}" > "$LOG_DIR/bidder_a.log" 2>&1 <<SQL &
begin;

set local request.jwt.claims = '{"sub":"$A"}';
set local role authenticated;

select public.place_bid('$ITEM', 250);

select pg_sleep(3);

commit;
SQL

PID_A=$!

# Wait until bidder A holds the item row lock.
# NOWAIT lets the test detect the lock without blocking.

LOCK_FOUND=0

for attempt in {1..50}; do
  if "${DB[@]}" -c \
    "select id from public.items where id = '$ITEM' for no key update nowait;" \
    > "$LOG_DIR/lock.log" 2>&1; then
    sleep 0.05
  elif grep -q "could not obtain lock" "$LOG_DIR/lock.log"; then
    LOCK_FOUND=1
    break
  else
    cat "$LOG_DIR/lock.log"
    exit 1
  fi
done

if [ "$LOCK_FOUND" -ne 1 ]; then
  wait "$PID_A" || true
  echo "FAIL: Could not confirm bidder A's lock"
  exit 1
fi

# Bidder B submits $300 while bidder A
# still holds the item lock.

"${DB[@]}" > "$LOG_DIR/bidder_b.log" 2>&1 <<SQL &
begin;

set local request.jwt.claims = '{"sub":"$B"}';
set local role authenticated;

select public.place_bid('$ITEM', 300);

commit;
SQL

PID_B=$!

STATUS_A=0
STATUS_B=0

wait "$PID_A" || STATUS_A=$?
wait "$PID_B" || STATUS_B=$?

echo ""
echo "Bidder A result:"
cat "$LOG_DIR/bidder_a.log"

echo ""
echo "Bidder B result:"
cat "$LOG_DIR/bidder_b.log"

if [ "$STATUS_A" -ne 0 ] || [ "$STATUS_B" -ne 0 ]; then
  echo "FAIL: A bidding request failed"
  exit 1
fi

echo ""
echo "Verifying final auction state..."

"${DB[@]}" <<SQL

do \$\$
declare
  actual_price numeric;
  actual_winner uuid;
begin

  select highest_bid
  into actual_price
  from public.get_bid_price('$ITEM');

  select bidder_id
  into actual_winner
  from public.bidder_max_bids
  where item_id = '$ITEM'
  order by max_amount desc, priority_order asc
  limit 1;

  if actual_price is distinct from 260 then
    raise exception
      'FAIL: Expected price 260, received %',
      actual_price;
  end if;

  if actual_winner is distinct from '$B'::uuid then
    raise exception 'FAIL: Incorrect winning bidder';
  end if;

  if (
    select count(*)
    from public.bidder_max_bids
    where item_id = '$ITEM'
  ) <> 2 then
    raise exception 'FAIL: Incorrect maximum bid count';
  end if;

  if (
    select count(*)
    from public.bids
    where item_id = '$ITEM'
  ) <> 2 then
    raise exception 'FAIL: Incorrect public bid count';
  end if;

  if not exists (
    select 1
    from public.bids
    where item_id = '$ITEM'
      and bidder_id = '$B'
      and amount = 260
  ) then
    raise exception 'FAIL: Incorrect public bid record';
  end if;

  raise notice 'PASS: Correct public price';
  raise notice 'PASS: Correct winning bidder';
  raise notice 'PASS: Both maximum bids preserved';
  raise notice 'PASS: Public bid records consistent';

end;
\$\$;

SQL

echo ""
echo "========================================"
echo "PROXY BIDDING CONCURRENCY TEST PASSED"
echo "========================================"
echo "Removing temporary test data..."
