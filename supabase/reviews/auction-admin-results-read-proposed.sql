-- REVIEW ONLY: do not run against the shared/live auction database.
-- Apply only after database-owner review and only in an isolated test DB.
--
-- Returns finalized outcomes for the explicitly requested auction cycle.
-- public.bids.amount and auction_internal.results.final_price are stored in
-- USD dollars with up to two decimals. Private maxima are never read.

begin;

create function public.admin_auction_results(p_auction_id uuid)
returns table (
  auction_id uuid,
  item_id uuid,
  item_title text,
  winning_bidder_id uuid,
  winner_display_name text,
  final_price numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null
    or not exists (
      select 1
      from public.approved_admins as admin
      where admin.user_id = auth.uid()
    )
  then
    raise exception 'Approved admin access is required'
      using errcode = '42501';
  end if;

  if p_auction_id is null then
    raise exception 'An auction cycle ID is required'
      using errcode = '22023';
  end if;

  -- The current cycle records finalization on auction_settings. Once reset,
  -- its immutable finalization timestamp is retained on auction_cycles.
  if not exists (
    select 1
    from auction_internal.auction_cycles as cycle
    where cycle.id = p_auction_id
      and (
        (
          cycle.reset_at is null
          and cycle.id = auction_internal.current_auction_id()
          and exists (
            select 1
            from public.auction_settings as settings
            where settings.id = 1
              and settings.finalized_at is not null
          )
        )
        or (
          cycle.reset_at is not null
          and cycle.finalized_at is not null
        )
      )
  ) then
    raise exception 'Finalized results are unavailable for this auction cycle'
      using errcode = 'PT409';
  end if;

  return query
  select result.auction_id,
         result.item_id,
         item.title::text,
         result.winning_bidder_id,
         case
           when result.winning_bidder_id is null then null::text
           else pg_catalog.left(
             coalesce(
               nullif(pg_catalog.btrim(user_record.raw_user_meta_data ->> 'full_name'), ''),
               nullif(pg_catalog.btrim(user_record.raw_user_meta_data ->> 'name'), ''),
               'Winner'
             ),
             120
           )
         end as winner_display_name,
         result.final_price
  from auction_internal.results as result
  join public.items as item
    on item.id = result.item_id
  left join auth.users as user_record
    on user_record.id = result.winning_bidder_id
  where result.auction_id = p_auction_id
  order by item.title, result.item_id;
end;
$function$;

-- Function EXECUTE is revoked from PUBLIC (including inherited access),
-- anon, and service_role. Only authenticated callers can reach the function;
-- it performs its own approved-admin membership check on every call.
revoke all on function public.admin_auction_results(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.admin_auction_results(uuid)
to authenticated;

commit;
