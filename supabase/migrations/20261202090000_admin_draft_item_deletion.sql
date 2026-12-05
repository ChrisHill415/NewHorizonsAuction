-- REVIEW-ONLY PROPOSAL. Do not apply until database-owner review and isolated
-- authorization, FK, and concurrency tests are complete.
--
-- Confirmed validated NO ACTION FKs from public.items.id:
--   auction_internal.notification_events.item_id
--   auction_internal.results.item_id
--   public.bidder_max_bids.item_id
--   public.bids.item_id
--
-- No auction_* legacy table is treated as a public.items dependency:
-- auction_bids, auction_email_jobs, and auction_orders reference the separate
-- public.auction_items system. No trigger or dependency-check RPC is needed.
--
-- This grants DELETE to authenticated, with RLS requiring an approved admin
-- and draft status. The four FK constraints enforce dependency protection
-- and serialize concurrent child writes against deletion.
-- NO ACTION/RESTRICT blocks deletion without changing related rows. This SQL
-- does not delete or modify Storage objects; item photo files are preserved.
--
-- Table owners, superusers, and BYPASSRLS roles can bypass RLS. Keep such
-- privileged credentials server-side and never expose them to browsers.
-- This migration only grants DELETE to authenticated; it does not revoke or
-- otherwise change existing privileges for service_role or other roles.

begin;

do $migration$
declare
  dependency record;
  child_relation oid;
  parent_relation oid;
  child_column smallint;
  parent_column smallint;
begin
  if to_regclass('public.items') is null
    or to_regclass('public.approved_admins') is null then
    raise exception 'public.items and public.approved_admins must exist.';
  end if;

  if not exists (
    select 1
    from pg_class
    where oid = 'public.items'::regclass
      and relrowsecurity
  ) then
    raise exception 'RLS must be enabled on public.items.';
  end if;

  if not exists (
    select 1
    from pg_class
    where oid = 'public.approved_admins'::regclass
      and relrowsecurity
  ) then
    raise exception 'RLS must be enabled on public.approved_admins.';
  end if;

  if not has_table_privilege(
    'authenticated',
    'public.approved_admins',
    'select'
  ) then
    raise exception 'authenticated must be able to check approved-admin membership under the existing approved_admins RLS policy.';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'items'
      and cmd in ('DELETE', 'ALL')
  ) then
    raise exception 'An existing public.items DELETE/ALL policy must be reviewed before adding the approved-admin policy.';
  end if;

  if exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.items'::regclass
      and not tgisinternal
      and (tgtype & 8) <> 0
  ) then
    raise exception 'A custom DELETE trigger on public.items must be reviewed before deletion is enabled.';
  end if;

  -- Refuse any FK action that could delete or rewrite dependent rows.
  if exists (
    select 1
    from pg_constraint
    where contype = 'f'
      and confrelid = 'public.items'::regclass
      and confdeltype not in ('a', 'r')
  ) then
    raise exception 'A foreign key referencing public.items uses an action other than NO ACTION/RESTRICT; review it before deletion.';
  end if;

  for dependency in
    select *
    from (values
      ('auction_internal', 'notification_events', 'item_id'),
      ('auction_internal', 'results', 'item_id'),
      ('public', 'bidder_max_bids', 'item_id'),
      ('public', 'bids', 'item_id')
    ) as required(schema_name, table_name, column_name)
  loop
    select child.oid, child_attribute.attnum
    into child_relation, child_column
    from pg_namespace child_namespace
    join pg_class child
      on child.relnamespace = child_namespace.oid
    join pg_attribute child_attribute
      on child_attribute.attrelid = child.oid
    where child_namespace.nspname = dependency.schema_name
      and child.relname = dependency.table_name
      and child.relkind in ('r', 'p')
      and child_attribute.attname = dependency.column_name
      and child_attribute.attnum > 0
      and not child_attribute.attisdropped;

    if not found then
      raise exception 'Required dependency %.%.% is missing.',
        dependency.schema_name,
        dependency.table_name,
        dependency.column_name;
    end if;

    select parent.oid, parent_attribute.attnum
    into parent_relation, parent_column
    from pg_class parent
    join pg_attribute parent_attribute
      on parent_attribute.attrelid = parent.oid
    where parent.oid = 'public.items'::regclass
      and parent_attribute.attname = 'id'
      and parent_attribute.attnum > 0
      and not parent_attribute.attisdropped;

    if not exists (
      select 1
      from pg_constraint fk
      where fk.contype = 'f'
        and fk.conrelid = child_relation
        and fk.confrelid = parent_relation
        and fk.convalidated
        and fk.confdeltype in ('a', 'r')
        and cardinality(fk.conkey) = 1
        and cardinality(fk.confkey) = 1
        and fk.conkey[1] = child_column
        and fk.confkey[1] = parent_column
    ) then
      raise exception 'A validated single-column NO ACTION/RESTRICT FK from %.%.% to public.items.id is required.',
        dependency.schema_name,
        dependency.table_name,
        dependency.column_name;
    end if;
  end loop;
end
$migration$;

grant delete on public.items to authenticated;

create policy "Approved admins can delete draft items"
  on public.items
  for delete
  to authenticated
  using (
    status = 'draft'
    and exists (
      select 1
      from public.approved_admins
      where user_id = (select auth.uid())
    )
  );

commit;
