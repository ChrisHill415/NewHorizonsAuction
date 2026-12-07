#!/usr/bin/env bash
set -euo pipefail

test_files=$(cd -- "$(dirname -- "$0")" && pwd)
mode=${1:-all}
if (( $# > 0 )); then shift; fi
if [[ ( "$mode" != all && "$mode" != sql ) || ( "$mode" == sql && $# -gt 0 ) ]]; then
  echo "Usage: bash supabase/tests/run_local_tests.sh [sql | all [--pairs N --contenders N --workers N]]" >&2
  exit 2
fi

# Never inherit a connection string, service, password, or remote host.
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSWORD PGPASSFILE
export PGUSER=auction_test
export LC_ALL=C

test_dir=$(mktemp -d /tmp/newhorizons-auction.XXXXXX)
cleanup() {
  if [[ -f "$test_dir/data/postmaster.pid" ]]; then
    pg_ctl -D "$test_dir/data" -m immediate -w stop >/dev/null
  fi
  rm -rf -- "$test_dir"
}
trap cleanup EXIT

initdb -D "$test_dir/data" -U "$PGUSER" -A trust --no-locale -E UTF8 >/dev/null
if ! pg_ctl -D "$test_dir/data" -l "$test_dir/postgres.log" \
  -o "-c listen_addresses='' -k $test_dir -p 55432" -w start >/dev/null; then
  cat "$test_dir/postgres.log" >&2
  exit 1
fi
touch "$test_dir/auction-test-cluster"

db=(psql -X -h "$test_dir" -p 55432 -v ON_ERROR_STOP=1 -P pager=off)
for name in auction_amounts auction_proxy auction_lifecycle auction_reset; do
  "${db[@]}" -d postgres -q -c "create database $name"
done

"${db[@]}" -d auction_amounts -q -f "$test_files/bidding_amounts.sql"
echo 'PASS: Original amount and storage regression'
"${db[@]}" -d auction_proxy -q -f "$test_files/proxy_bidding.sql"
if [[ "$mode" == all ]]; then
  bash "$test_files/proxy_concurrency.sh" "$test_dir"
fi
"${db[@]}" -d auction_proxy -q -f "$test_files/auction_upgrade.sql"
"${db[@]}" -d auction_lifecycle -q -v with_lifecycle=1 -f "$test_files/proxy_bidding.sql"
"${db[@]}" -d auction_lifecycle -q -f "$test_files/auction_lifecycle.sql"
"${db[@]}" -d auction_reset -q -f "$test_files/auction_reset.sql"
"${db[@]}" -d auction_lifecycle -q -o /dev/null -f "$test_files/../ops/auction-preflight.sql"
echo 'PASS: Read-only preflight SQL executed on the local schema'
if [[ "$mode" == all ]]; then
  python3 -B "$test_files/auction_reset_concurrency.py" "$test_dir"
  python3 "$test_files/auction_load.py" "$test_dir" "$@"
fi
