-- ISOLATED DATABASE TESTS ONLY. Never run against production/shared data.
-- Run after applying the proposed draft-deletion migration to a disposable
-- Supabase/PostgreSQL clone, as a database owner able to SET ROLE authenticated.
-- The entire test transaction is rolled back at the end.
--
-- Authorization coverage:
--   * approved admin deletes an unreferenced draft;
--   * approved admin cannot delete a published item;
--   * non-admin cannot delete a draft.
--
-- FK coverage:
--   * for every confirmed dependency table that currently has a reference,
--     attempt to delete one referenced parent and require SQLSTATE 23503.
--     A NOTICE reports a table with no fixture reference; seed one in the
--     disposable clone to exercise that FK.

begin;

create temporary table deletion_test_actor on commit drop as
select (
  select user_id
  from public.approved_admins
  order by user_id
  limit 1
) as approved_admin_id,
gen_random_uuid() as non_admin_id;

create temporary table deletion_test_items (
  scenario text primary key,
  item_id uuid not null unique
) on commit drop;

insert into deletion_test_items (scenario, item_id)
values
  ('admin_draft', gen_random_uuid()),
  ('non_admin_draft', gen_random_uuid()),
  ('published', gen_random_uuid());

do $setup_check$
begin
  if (select approved_admin_id from deletion_test_actor) is null then
    raise exception 'Test requires at least one approved_admins row.';
  end if;
  if not exists (
    select 1
    from pg_class
    where oid = 'public.items'::regclass
      and relrowsecurity
  ) then
    raise exception 'Test requires RLS enabled on public.items.';
  end if;
end
$setup_check$;

insert into public.items (
  id,
  title,
  description,
  retail_value,
  minimum_bid,
  bid_increment,
  donor_url,
  category,
  status
)
select test_item.item_id,
       'Deletion test ' || test_item.scenario || ' ' || test_item.item_id,
       'Disposable deletion authorization fixture.',
       10,
       1,
       0.5,
       null,
       'Other item',
       case when test_item.scenario = 'published' then 'published' else 'draft' end
from deletion_test_items as test_item;

select set_config(
  'test.deletion.admin_draft_id',
  (select item_id::text from deletion_test_items where scenario = 'admin_draft'),
  true
);
select set_config(
  'test.deletion.non_admin_draft_id',
  (select item_id::text from deletion_test_items where scenario = 'non_admin_draft'),
  true
);
select set_config(
  'test.deletion.published_id',
  (select item_id::text from deletion_test_items where scenario = 'published'),
  true
);
select set_config(
  'test.deletion.non_admin_id',
  (select non_admin_id::text from deletion_test_actor),
  true
);
select set_config(
  'request.jwt.claim.sub',
  (select approved_admin_id::text from deletion_test_actor),
  true
);
select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub',
    (select approved_admin_id::text from deletion_test_actor),
    'role',
    'authenticated'
  )::text,
  true
);

-- Use the real approved-admin identity for the allowed and published tests.
set local role authenticated;

do $admin_authorization_tests$
declare
  affected_rows bigint;
begin
  delete from public.items
  where id = current_setting('test.deletion.admin_draft_id')::uuid
    and status = 'draft';
  get diagnostics affected_rows = row_count;
  if affected_rows <> 1 then
    raise exception 'FAIL: approved admin could not delete an unreferenced draft; rows affected=%', affected_rows;
  end if;
  raise notice 'PASS: approved admin deleted an unreferenced draft.';

  delete from public.items
  where id = current_setting('test.deletion.published_id')::uuid;
  get diagnostics affected_rows = row_count;
  if affected_rows <> 0 then
    raise exception 'FAIL: approved admin deleted a published item.';
  end if;
  raise notice 'PASS: approved admin could not delete a published item.';
end
$admin_authorization_tests$;

-- Use a UUID that is not in approved_admins for the non-admin test.
select set_config(
  'request.jwt.claim.sub',
  current_setting('test.deletion.non_admin_id'),
  true
);
select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub',
    current_setting('test.deletion.non_admin_id'),
    'role',
    'authenticated'
  )::text,
  true
);

do $non_admin_authorization_test$
declare
  affected_rows bigint;
begin
  delete from public.items
  where id = current_setting('test.deletion.non_admin_draft_id')::uuid
    and status = 'draft';
  get diagnostics affected_rows = row_count;
  if affected_rows <> 0 then
    raise exception 'FAIL: non-admin deleted a draft; rows affected=%', affected_rows;
  end if;
  raise notice 'PASS: non-admin could not delete a draft.';
end
$non_admin_authorization_test$;

reset role;

do $authorization_result_checks$
begin
  if exists (
    select 1 from public.items
    where id = current_setting('test.deletion.admin_draft_id')::uuid
  ) then
    raise exception 'FAIL: eligible draft still exists after approved-admin delete.';
  end if;
  if not exists (
    select 1 from public.items
    where id = current_setting('test.deletion.published_id')::uuid
      and status = 'published'
  ) then
    raise exception 'FAIL: published item was changed.';
  end if;
  if not exists (
    select 1 from public.items
    where id = current_setting('test.deletion.non_admin_draft_id')::uuid
      and status = 'draft'
  ) then
    raise exception 'FAIL: non-admin draft was deleted or changed.';
  end if;
  raise notice 'PASS: deleted row was absent; denied rows remained unchanged.';
end
$authorization_result_checks$;

-- Exercise each actual FK with an existing referenced parent in the isolated
-- clone. The sub-block rolls back any attempted DELETE on FK violation.
do $foreign_key_tests$
declare
  dependency record;
  referenced_item_id uuid;
  affected_rows bigint;
begin
  for dependency in
    select *
    from (values
      ('auction_internal', 'notification_events'),
      ('auction_internal', 'results'),
      ('public', 'bidder_max_bids'),
      ('public', 'bids')
    ) as required(schema_name, table_name)
  loop
    execute format(
      'select item_id from %I.%I where item_id is not null limit 1',
      dependency.schema_name,
      dependency.table_name
    )
    into referenced_item_id;

    if referenced_item_id is null then
      raise notice 'SKIP: %.% has no referenced-item fixture; add one in this isolated clone to exercise its FK.',
        dependency.schema_name,
        dependency.table_name;
      continue;
    end if;

    begin
      delete from public.items where id = referenced_item_id;
      get diagnostics affected_rows = row_count;
      if affected_rows <> 0 then
        raise exception 'FAIL: deleting item % succeeded despite a reference in %.%.',
          referenced_item_id,
          dependency.schema_name,
          dependency.table_name;
      end if;
      raise exception 'FAIL: delete affected zero rows without raising foreign_key_violation for %.%.',
        dependency.schema_name,
        dependency.table_name;
    exception
      when foreign_key_violation then
        raise notice 'PASS: %.% FK blocked deletion of referenced item %.',
          dependency.schema_name,
          dependency.table_name,
          referenced_item_id;
    end;
  end loop;
end
$foreign_key_tests$;

rollback;
