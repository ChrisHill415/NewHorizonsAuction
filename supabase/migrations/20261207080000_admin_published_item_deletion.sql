-- Updates the existing approved-admin DELETE policy without changing grants,
-- foreign keys, Storage objects, or any other policy.
-- Deletion is allowed only for draft/published items with no dependent history;
-- validated NO ACTION/RESTRICT foreign keys remain responsible for blocking
-- deletes and protecting against concurrent child inserts.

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
  ) or not exists (
    select 1
    from pg_class
    where oid = 'public.approved_admins'::regclass
      and relrowsecurity
  ) then
    raise exception 'RLS must remain enabled on public.items and public.approved_admins.';
  end if;

  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'items'
      and policyname = 'Approved admins can delete draft items'
      and cmd = 'DELETE'
      and 'authenticated' = any (roles)
  ) then
    raise exception 'The existing approved-admin draft DELETE policy was not found; review the live policy before updating it.';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'items'
      and cmd in ('DELETE', 'ALL')
      and policyname <> 'Approved admins can delete draft items'
  ) then
    raise exception 'Another public.items DELETE/ALL policy must be reviewed before updating the approved-admin policy.';
  end if;

  if exists (
    select 1
    from pg_constraint
    where contype = 'f'
      and confrelid = 'public.items'::regclass
      and confdeltype not in ('a', 'r')
  ) then
    raise exception 'A foreign key referencing public.items uses an action other than NO ACTION/RESTRICT; deletion must remain disabled.';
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

    if not found or not exists (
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

  if exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.items'::regclass
      and not tgisinternal
      and (tgtype & 8) <> 0
  ) then
    raise exception 'A custom DELETE trigger on public.items must be reviewed to ensure item photos remain in Storage.';
  end if;
end
$migration$;

drop policy "Approved admins can delete draft items" on public.items;

create policy "Approved admins can delete eligible items"
  on public.items
  for delete
  to authenticated
  using (
    status in ('draft', 'published')
    and exists (
      select 1
      from public.approved_admins
      where user_id = (select auth.uid())
    )
  );

commit;
