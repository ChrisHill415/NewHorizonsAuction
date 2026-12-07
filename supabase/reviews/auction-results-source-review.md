# Auction results source review

## Shared application trace

Latest shared `main` inspected at commit
`2cede6720035d344114ea38cdc0dfe7b4c0e3799` has distinct auction code paths.
The current public item detail route uses the `public.items` bidding flow:
`app/items/[id]/page.tsx` passes `minimum_bid` and `bid_increment` directly
to `ItemBidBox`, which calls `supabase.rpc("place_bid", { p_item_id,
p_amount })`. The current bid entry is parsed as a dollar number in the UI;
there is no API conversion between that UI and the RPC. The lifecycle
finalizer `auction_internal.finalize_auction()` writes this flow's outcomes
to `auction_internal.results`.

The separate legacy `AuctionCatalog` calls `dollarsToCents`, posts the cents
integer to `/api/items/[id]/bid`, and that API invokes
`auction_place_bid(p_item_id, p_bidder_id, p_amount, p_request_id)`. That
flow uses `auction_items`, `auction_bids`, and the `auction_close_due()`
worker, whose order records live in `public.auction_orders`. It is not the
source for `auction_internal.results` and must never be used as a fallback.

The lifecycle schema enables RLS and revokes direct access to
`auction_internal.results` from browser roles and `service_role`. The latest
shared code has no approved-admin result-list function. Its
`auction_bidder_items(uuid)` routine is service-role-only, filters to one
bidder, reads private `bidder_max_bids.max_amount`, and returns that maximum
as `amount`; it is not suitable for an admin results page. The finalizer
returns only a boolean and must not be invoked to read results.

The end-to-end units for the results source are USD dollars:

1. The admin form's dollar text fields are parsed by `parseMoney` in
   `app/api/admin/items/shared.ts` as JavaScript numeric dollars.
   `buildItemWrite` preserves those numeric values in `minimum_bid` and
   `bid_increment`; `app/api/admin/items/route.ts` writes them to
   `public.items` without multiplying by 100.
2. The public item detail route passes those database values directly to
   `ItemBidBox`. That UI parses the bidder's entry with `Number(text)` and
   calls `supabase.rpc("place_bid", { p_item_id: itemId, p_amount: dollars })`.
   It does not call `dollarsToCents` and does not send the bid through an API
   route.
3. `public.place_bid(p_item_id uuid, p_amount numeric)` compares
   `p_amount` directly with `items.minimum_bid`, `items.bid_increment`, and
   recorded public bid amounts. It inserts the computed public price
   directly into `public.bids.amount`; there is no cents conversion in SQL.
4. `auction_internal.finalize_auction()` selects `bid.amount` from
   `public.bids` and inserts it unchanged into
   `auction_internal.results.final_price`.
5. The separate bidder-history adapter multiplies `result.final_price` by
   100 only to present this dollar value to its cents-based UI formatter.
   Existing lifecycle SQL tests also assert `final_price = 300` and
   `final_price = 100` directly.

Therefore the results reader returns `final_price` unchanged as a USD dollar
amount (for example `123.45`); it must not divide by 100. It must never read
`bidder_max_bids.max_amount`.

The current review page reads the finalized state but does not fabricate
outcomes. The proposed admin reader is still unapplied and requires isolated
database review and tests before it is considered safe to deploy.

The proposed reader also requires the requested current cycle ID to equal
`auction_internal.current_auction_id()` and the settings row to be finalized.
Archived cycles are validated against their own retained finalized timestamp.
The isolated known-price fixture has not been run: no isolated Supabase or
PostgreSQL runtime/tools/connection are available here. Static source and
existing lifecycle-test evidence establishes the intended dollar units, but
does not substitute for the requested runtime fixture. The SQL remains a
review proposal and must stay unapplied until a fixture confirms a `123.45`
stored final price is returned/rendered as `$123.45`.

## Read-only Supabase SQL Editor queries

These queries inspect schema metadata and routine definitions only. They
perform no writes and do not call finalization.

### Object kinds and row security

```sql
with requested(schema_name, relation_name) as (
  values
    ('auction_internal', 'results'),
    ('public', 'auction_orders'),
    ('public', 'items'),
    ('auth', 'users')
)
select r.schema_name,
       r.relation_name,
       c.relkind,
       case c.relkind
         when 'r' then 'ordinary table'
         when 'p' then 'partitioned table'
         when 'v' then 'view'
         when 'm' then 'materialized view'
         when 'f' then 'foreign table'
         else coalesce(c.relkind::text, 'missing')
       end as object_type,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced
from requested r
left join pg_namespace n on n.nspname = r.schema_name
left join pg_class c on c.relnamespace = n.oid
                     and c.relname = r.relation_name
order by r.schema_name, r.relation_name;
```

### Result/order/item/user columns

```sql
select table_schema,
       table_name,
       ordinal_position,
       column_name,
       data_type,
       udt_schema,
       udt_name,
       is_nullable,
       column_default
from information_schema.columns
where (table_schema, table_name) in (
  ('auction_internal', 'results'),
  ('public', 'auction_orders'),
  ('public', 'items'),
  ('auth', 'users')
)
order by table_schema, table_name, ordinal_position;
```

### Keys, checks, and foreign keys

```sql
select n.nspname as table_schema,
       c.relname as table_name,
       con.conname,
       con.contype,
       con.convalidated,
       pg_get_constraintdef(con.oid) as definition
from pg_constraint con
join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where (n.nspname, c.relname) in (
  ('auction_internal', 'results'),
  ('public', 'auction_orders'),
  ('public', 'items')
)
order by n.nspname, c.relname, con.conname;
```

### RLS policies and table grants

```sql
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where (schemaname, tablename) in (
  ('auction_internal', 'results'),
  ('public', 'auction_orders'),
  ('public', 'items'),
  ('auth', 'users')
)
order by schemaname, tablename, policyname;
```

```sql
select table_schema,
       table_name,
       grantee,
       privilege_type,
       is_grantable
from information_schema.role_table_grants
where (table_schema, table_name) in (
  ('auction_internal', 'results'),
  ('public', 'auction_orders'),
  ('public', 'items'),
  ('auth', 'users')
)
order by table_schema, table_name, grantee, privilege_type;
```

```sql
select n.nspname as schema_name,
       r.rolname as role_name,
       has_schema_privilege(r.rolname, n.oid, 'USAGE') as can_use_schema,
       has_schema_privilege(r.rolname, n.oid, 'CREATE') as can_create_objects
from pg_namespace n
cross join pg_roles r
where n.nspname in ('auction_internal', 'public', 'auth')
  and r.rolname in ('anon', 'authenticated', 'service_role', 'postgres')
order by n.nspname, r.rolname;
```

### Existing routines that reference results or expose result reads

```sql
select n.nspname as routine_schema,
       p.proname as routine_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prokind,
       p.prosecdef as security_definer,
       p.proconfig as settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can_execute,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where p.prokind in ('f', 'p')
  and (
    pg_get_functiondef(p.oid) ilike '%auction_internal.results%'
    or p.proname ilike '%result%'
    or p.proname ilike '%winner%'
    or p.proname = 'auction_bidder_items'
  )
order by n.nspname, p.proname, pg_get_function_identity_arguments(p.oid);
```

This last query returns definitions for owner review; inspect them without
calling any routine. In particular, do not call
`auction_finalize_for_notifications`, `finalize_auction`,
`auction_close_due`, or `auction_bidder_items` to populate the results page.

The results page should only be completed with item title, winner identity,
and final price after the database owner confirms a safe approved-admin read
operation and its access policy. Paid tracking, schedule saving, and item
deletion remain disabled.
