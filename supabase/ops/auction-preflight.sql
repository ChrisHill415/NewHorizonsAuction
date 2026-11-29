-- Read-only inventory. Run as the trusted database operator before deployment.
begin transaction read only;

select table_schema, table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where (table_schema = 'public' and table_name in (
        'items', 'bids', 'bidder_max_bids', 'approved_admins', 'auction_settings',
        'auction_results', 'auction', 'auctions', 'payments'
      )) or table_schema = 'auction_internal'
order by table_schema, table_name, ordinal_position;

select namespace.nspname as schema_name, relation.relname as relation_name,
       pg_get_userbyid(relation.relowner) as owner, relation.relrowsecurity as rls,
       role.rolname as api_role,
       has_table_privilege(role.oid, relation.oid, 'SELECT') as table_read,
       has_any_column_privilege(role.oid, relation.oid, 'SELECT') as any_column_read,
       has_table_privilege(role.oid, relation.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') as table_write,
       has_any_column_privilege(role.oid, relation.oid, 'INSERT,UPDATE') as any_column_write
from pg_class as relation
join pg_namespace as namespace on namespace.oid = relation.relnamespace
cross join pg_roles as role
where role.rolname in ('anon', 'authenticated', 'service_role')
  and relation.relkind in ('r', 'p', 'v')
  and ((namespace.nspname = 'public' and relation.relname in ('items', 'bids', 'bidder_max_bids',
        'approved_admins', 'auction_settings', 'auction_results', 'auction', 'auctions', 'payments'))
        or namespace.nspname = 'auction_internal')
order by 1, 2, 5;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'auction_internal'
  or (schemaname = 'public' and tablename in ('items', 'bids', 'bidder_max_bids', 'approved_admins', 'auction_settings'))
order by 1, 2, 3;

select procedure.oid::regprocedure as signature, pg_get_userbyid(procedure.proowner) as owner,
       procedure.prosecdef as definer, procedure.proconfig as settings,
       has_function_privilege('anon', procedure.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', procedure.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role', procedure.oid, 'EXECUTE') as service_execute
from pg_proc as procedure
join pg_namespace as namespace on namespace.oid = procedure.pronamespace
where (namespace.nspname = 'public' and procedure.proname in (
    'place_bid', 'get_bid_price', 'get_bid_history', 'get_auction_window', 'reset_auction'
  ))
  or namespace.nspname = 'auction_internal'
order by 1;

select conrelid::regclass as referencing_table, confrelid::regclass as referenced_table,
       pg_get_constraintdef(oid) as foreign_key
from pg_constraint
where contype = 'f' and (
  conrelid = to_regclass('public.approved_admins')
  or confrelid in (to_regclass('public.items'), to_regclass('public.bids'),
    to_regclass('public.bidder_max_bids'), to_regclass('auction_internal.results'))
)
order by 1, 2;

select to_regnamespace('auction_internal') as internal_schema,
       to_regclass('supabase_migrations.schema_migrations') as migration_history,
       exists (select 1 from pg_extension where extname = 'pg_cron') as cron_installed;

commit;
