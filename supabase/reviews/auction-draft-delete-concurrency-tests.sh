#!/bin/bash
set -euo pipefail

if [[ $# -ne 4 ]]; then
  echo "Usage: $0 LOCAL_SOCKET_DIR PORT DATABASE USER" >&2
  exit 2
fi

socket_dir=$1
port=$2
database=$3
db_user=$4

case "$socket_dir" in
  /*) ;;
  *) echo "Refusing non-local PostgreSQL host; provide an absolute Unix socket directory." >&2; exit 2 ;;
esac
case "$port" in
  ''|*[!0-9]*) echo "Port must be numeric." >&2; exit 2 ;;
esac

psql_local() {
  psql --no-psqlrc --no-password \
    --host="$socket_dir" \
    --port="$port" \
    --username="$db_user" \
    --dbname="$database" \
    "$@"
}

identity=$(psql_local --tuples-only --no-align --command \
  "select current_database() || '|' || coalesce(inet_server_addr()::text, 'local-socket')")
if [[ "$identity" != "$database|local-socket" ]]; then
  echo "Refusing unexpected PostgreSQL target: $identity" >&2
  exit 2
fi

temp_dir=$(mktemp -d "${TMPDIR:-/tmp}/auction-delete-concurrency.XXXXXX")
cleanup() {
  rm -f \
    "$temp_dir/child-first-reference.log" \
    "$temp_dir/child-first-delete.log" \
    "$temp_dir/delete-first-delete.log" \
    "$temp_dir/delete-first-reference.log"
  rmdir "$temp_dir"
}
trap cleanup EXIT

wait_for_lock() {
  local app_name=$1
  local attempt
  for attempt in $(seq 1 120); do
    if psql_local --tuples-only --no-align --command \
      "select exists (select 1 from pg_stat_activity where application_name = '$app_name' and wait_event_type = 'Lock' and state = 'active')" \
      | grep -qx t; then
      return 0
    fi
    sleep 0.05
  done
  echo "FAIL: session $app_name never waited on a PostgreSQL lock." >&2
  return 1
}

expect_fk_failure() {
  local pid=$1
  local output=$2
  if wait "$pid"; then
    echo "FAIL: concurrent statement unexpectedly succeeded." >&2
    return 1
  fi
  if ! grep -q '23503' "$output"; then
    echo "FAIL: expected SQLSTATE 23503; output follows:" >&2
    cat "$output" >&2
    return 1
  fi
}

assert_count() {
  local sql=$1
  local expected=$2
  local actual
  actual=$(psql_local --tuples-only --no-align --command "$sql")
  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL: expected $expected rows, got $actual for: $sql" >&2
    return 1
  fi
}

child_first_item=$(psql_local --tuples-only --no-align --command "select gen_random_uuid()")
delete_first_item=$(psql_local --tuples-only --no-align --command "select gen_random_uuid()")

psql_local --quiet --command "
  insert into public.items (id, title, status) values
    ('$child_first_item', 'Synthetic child-first concurrency item', 'draft'),
    ('$delete_first_item', 'Synthetic delete-first concurrency item', 'draft')
"

child_first_delete="auction-delete-child-first-delete"
PGAPPNAME=auction-delete-child-first-reference psql_local \
  --set=ON_ERROR_STOP=1 \
  --command "begin; insert into public.bids(item_id) values ('$child_first_item'); select pg_sleep(5); commit" \
  >"$temp_dir/child-first-reference.log" 2>&1 &
child_first_ref_pid=$!
sleep 0.25
PGAPPNAME="$child_first_delete" psql_local \
  --set=ON_ERROR_STOP=1 \
  --set=VERBOSITY=verbose \
  --command "begin; delete from public.items where id = '$child_first_item'; commit" \
  >"$temp_dir/child-first-delete.log" 2>&1 &
child_first_delete_pid=$!
wait_for_lock "$child_first_delete"
wait "$child_first_ref_pid"
expect_fk_failure "$child_first_delete_pid" "$temp_dir/child-first-delete.log"
assert_count "select count(*) from public.items where id = '$child_first_item'" 1
assert_count "select count(*) from public.bids where item_id = '$child_first_item'" 1
echo "PASS: committed child reference serialized before deletion; delete failed with 23503."

delete_first_insert="auction-delete-delete-first-reference"
PGAPPNAME=auction-delete-delete-first-delete psql_local \
  --set=ON_ERROR_STOP=1 \
  --command "begin; delete from public.items where id = '$delete_first_item'; select pg_sleep(5); commit" \
  >"$temp_dir/delete-first-delete.log" 2>&1 &
delete_first_delete_pid=$!
sleep 0.25
PGAPPNAME="$delete_first_insert" psql_local \
  --set=ON_ERROR_STOP=1 \
  --set=VERBOSITY=verbose \
  --command "begin; insert into public.bids(item_id) values ('$delete_first_item'); commit" \
  >"$temp_dir/delete-first-reference.log" 2>&1 &
delete_first_insert_pid=$!
wait_for_lock "$delete_first_insert"
wait "$delete_first_delete_pid"
expect_fk_failure "$delete_first_insert_pid" "$temp_dir/delete-first-reference.log"
assert_count "select count(*) from public.items where id = '$delete_first_item'" 0
assert_count "select count(*) from public.bids where item_id = '$delete_first_item'" 0
echo "PASS: committed deletion serialized before child reference; insert failed with 23503."
