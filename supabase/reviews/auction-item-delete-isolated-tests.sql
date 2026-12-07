-- ISOLATED DATABASE TESTS ONLY. Run in the disposable local clone created by
-- auction-draft-delete-local-setup.sql after applying both deletion migrations.
-- The transaction rolls all fixtures and deletions back.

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
  ('admin_published', gen_random_uuid()),
  ('non_admin_draft', gen_random_uuid()),
  ('unsupported_status', gen_random_uuid()),
  ('notification_history', gen_random_uuid()),
  ('result_history', gen_random_uuid()),
  ('max_bid_history', gen_random_uuid()),
  ('bid_history', gen_random_uuid());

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
       case
         when test_item.scenario = 'unsupported_status' then 'paused'
         when test_item.scenario in (
           'admin_published',
           'notification_history',
           'result_history',
           'max_bid_history',
           'bid_history'
         ) then 'published'
         else 'draft'
       end
from deletion_test_items as test_item;

insert into auction_internal.notification_events (item_id)
select item_id from deletion_test_items where scenario = 'notification_history';
insert into auction_internal.results (item_id)
select item_id from deletion_test_items where scenario = 'result_history';
insert into public.bidder_max_bids (item_id)
select item_id from deletion_test_items where scenario = 'max_bid_history';
insert into public.bids (item_id)
select item_id from deletion_test_items where scenario = 'bid_history';

select set_config(
  'test.deletion.admin_draft_id',
  (select item_id::text from deletion_test_items where scenario = 'admin_draft'),
  true
);
select set_config(
  'test.deletion.admin_published_id',
  (select item_id::text from deletion_test_items where scenario = 'admin_published'),
  true
);
select set_config(
  'test.deletion.non_admin_draft_id',
  (select item_id::text from deletion_test_items where scenario = 'non_admin_draft'),
  true
);
select set_config(
  'test.deletion.unsupported_status_id',
  (select item_id::text from deletion_test_items where scenario = 'unsupported_status'),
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

set local role authenticated;

do $approved_admin_tests$
declare
  affected_rows bigint;
begin
  delete from public.items
  where id = current_setting('test.deletion.admin_draft_id')::uuid;
  get diagnostics affected_rows = row_count;
  if affected_rows <> 1 then
    raise exception 'FAIL: approved admin could not delete an unreferenced draft; rows affected=%', affected_rows;
  end if;
  raise notice 'PASS: approved admin deleted an unreferenced draft.';

  delete from public.items
  where id = current_setting('test.deletion.admin_published_id')::uuid;
  get diagnostics affected_rows = row_count;
  if affected_rows <> 1 then
    raise exception 'FAIL: approved admin could not delete an unreferenced published item; rows affected=%', affected_rows;
  end if;
  raise notice 'PASS: approved admin deleted an unreferenced published item.';

  delete from public.items
  where id = current_setting('test.deletion.unsupported_status_id')::uuid;
  get diagnostics affected_rows = row_count;
  if affected_rows <> 0 then
    raise exception 'FAIL: approved admin deleted an item with an unsupported status.';
  end if;
  raise notice 'PASS: approved admin could not delete an unsupported item status.';
end
$approved_admin_tests$;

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

do $non_admin_test$
declare
  affected_rows bigint;
begin
  delete from public.items
  where id = current_setting('test.deletion.non_admin_draft_id')::uuid;
  get diagnostics affected_rows = row_count;
  if affected_rows <> 0 then
    raise exception 'FAIL: non-admin deleted a draft; rows affected=%', affected_rows;
  end if;
  raise notice 'PASS: non-admin could not delete a draft.';
end
$non_admin_test$;

reset role;

do $history_fk_tests$
declare
  dependency record;
  referenced_item_id uuid;
  affected_rows bigint;
begin
  for dependency in
    select *
    from (values
      ('auction_internal', 'notification_events', 'notification_history'),
      ('auction_internal', 'results', 'result_history'),
      ('public', 'bidder_max_bids', 'max_bid_history'),
      ('public', 'bids', 'bid_history')
    ) as required(schema_name, table_name, scenario)
  loop
    select item_id
    into referenced_item_id
    from deletion_test_items
    where scenario = dependency.scenario;

    begin
      delete from public.items where id = referenced_item_id;
      get diagnostics affected_rows = row_count;
      if affected_rows <> 0 then
        raise exception 'FAIL: delete affected zero rows without a foreign-key violation for %.%.',
          dependency.schema_name,
          dependency.table_name;
      end if;
      raise exception 'FAIL: %.% did not block deletion of published item %.',
        dependency.schema_name,
        dependency.table_name,
        referenced_item_id;
    exception
      when foreign_key_violation then
        raise notice 'PASS: %.% history blocked published-item deletion.',
          dependency.schema_name,
          dependency.table_name;
    end;
  end loop;
end
$history_fk_tests$;

do $final_state_checks$
begin
  if exists (
    select 1 from public.items
    where id in (
      current_setting('test.deletion.admin_draft_id')::uuid,
      current_setting('test.deletion.admin_published_id')::uuid
    )
  ) then
    raise exception 'FAIL: eligible draft or published item still exists after deletion.';
  end if;
  if not exists (
    select 1 from public.items
    where id = current_setting('test.deletion.non_admin_draft_id')::uuid
      and status = 'draft'
  ) then
    raise exception 'FAIL: non-admin draft was deleted or changed.';
  end if;
  if not exists (
    select 1 from public.items
    where id = current_setting('test.deletion.unsupported_status_id')::uuid
      and status = 'paused'
  ) then
    raise exception 'FAIL: item with an unsupported status was deleted or changed.';
  end if;
  if (
    select count(*)
    from public.items item
    join deletion_test_items test_item on test_item.item_id = item.id
    where test_item.scenario in (
      'notification_history',
      'result_history',
      'max_bid_history',
      'bid_history'
    )
  ) <> 4 then
    raise exception 'FAIL: one or more items with history were deleted.';
  end if;
  raise notice 'PASS: eligible rows were deleted; denied and history-backed rows remained.';
end
$final_state_checks$;

rollback;
