do $$
begin
  if current_user <> 'auction_test' or inet_server_addr() is not null
    or current_database() not in ('auction_amounts', 'auction_proxy', 'auction_lifecycle', 'auction_reset') then
    raise exception 'Use the socket-only test cluster created by supabase/tests/run_local_tests.sh';
  end if;
end;
$$;
