# Shared Supabase rollout

The two November lifecycle migrations have been exercised on local PostgreSQL. Shared Supabase currently has the previously reported manual bidding and proxy deployments. Deployment requires approval for database changes. Cron activation requires separate approval.

## Read-only preflight

1. Confirm the shared project and target environment with the team. Run [auction-preflight.sql](ops/auction-preflight.sql) under a trusted SQL role. Check the actual `items.status` and price column types, `items` and Auth UUID keys, RPC signatures and owners, RLS and grants, and admin schedule/results/payment relations. Confirm that `auction_internal` is absent before applying the new schema and remains outside exposed Data API schemas afterward. Check for existing lifecycle objects under other names and adapt the migration to the canonical schedule if found.
2. Compare `pg_get_functiondef('public.place_bid(uuid,numeric)'::regprocedure)` and `pg_get_functiondef('public.get_bid_price(uuid)'::regprocedure)` to the local baseline. Confirm ownership can support the existing definer RPC and that the operator/scheduler role can access the underlying relations. Verify both prior migrations by their applied definitions. Check both versions in `supabase_migrations.schema_migrations` if the relation exists.
3. Check for leftover fixture data by exact UUIDs from the previous testing record. The known test item returned zero rows through both public endpoints. Use privileged counts of `items.id`, `bids.item_id`, and `bidder_max_bids.item_id` to include unpublished and private rows. If the prior test accounts' IDs are available, verify bid rows and Auth users only for those IDs. Review any remnants with the owner before cleanup. Keep identifiers and credentials out of PR text.
4. Audit existing bid consistency using counts. Per item, compare the highest public price to the winning ranked maximum and confirm the bidder on that public record matches the first row ordered by `max_amount DESC, priority_order ASC`. Check that public rows and maxima both exist for items with activity, that tied maxima have distinct priority, and whether any items with activity are unpublished. Reconcile discrepancies with the owners before running finalization. Use a private query session so the maximums stay private.
5. Obtain the actual schedule and confirm the roster policy with Jennifer. Preserve schema definitions and use the project's approved backup or recovery process. Rehearse the two migrations and cron in an isolated Supabase environment before shared rollout.

## Apply the lifecycle migrations

1. Coordinate a rollout before bidding opens. Apply [20261130120000](migrations/20261130120000_auction_lifecycle_schema.sql) and then [20261130121000](migrations/20261130121000_auction_lifecycle_functions.sql), each in its entirety and using the agreed trusted role. Each file uses a transaction. The first creates storage. The second enables fail-closed timing and replaces the implementation of `place_bid` while keeping its signature. Until a schedule is stored, bids return `PT503`.
2. Keep the November 18 and November 29 definitions in the PR as the historical baseline. If the team adopts the Supabase CLI, reconcile each manually applied migration in history only after confirming its schema changes. For each verified missing version, `supabase migration repair VERSION --status applied` records history. Review the linked project and migration list first. Inspect a dry run and approve only the intended pending changes. [Supabase CLI migration repair reference](https://supabase.com/docs/reference/cli/supabase-migration-repair)
3. Store the approved dates with explicit offsets or the UTC ISO strings returned by the admin form. Replace the placeholders before executing. Keep the public timing endpoint and any admin UI on this canonical row.

```sql
insert into public.auction_settings as settings (id, starts_at, ends_at)
values (1, '<approved-start-iso-with-offset>'::timestamptz,
           '<approved-end-iso-with-offset>'::timestamptz)
on conflict (id) do update
set starts_at = excluded.starts_at, ends_at = excluded.ends_at
where settings.finalized_at is null and clock_timestamp() < settings.ends_at
returning starts_at, ends_at;
```

The command should return one row. A zero-row result means the existing auction is expired or finalized. Use the team's approved recovery process for corrections in that state. Eastern Time changes offsets with daylight saving. An ambiguous `datetime-local` value needs a confirmed absolute instant before writing.

## Activate and monitor close

After scheduler approval, enable Supabase Cron if needed and run [enable-auction-close-cron.sql](ops/enable-auction-close-cron.sql) under the trusted role. Check that the named job is unique and uses the expected database and role before activation. It polls every minute with no Vercel route, network call, or credential in the job command. `finalize_auction()` returns `false` for an unconfigured, early, or already-finalized auction and `true` for the transaction that writes results. The polling interval affects results availability. The bid cutoff uses the database clock independently of the job. [Supabase Cron install](https://supabase.com/docs/guides/cron/install), [Supabase Cron quickstart](https://supabase.com/docs/guides/cron/quickstart)

```sql
select jobid, schedule, username, active from cron.job
where jobname = 'new-horizons-auction-finalize';

select run.status, run.start_time, run.end_time, run.return_message
from cron.job_run_details as run join cron.job as job using (jobid)
where job.jobname = 'new-horizons-auction-finalize'
order by run.start_time desc limit 10;
```

## Verify shared API and Vercel integration

- Confirm `get_auction_window()` can read the expected timestamps and phase in the anonymous and authenticated Data API. Verify only intended RPCs are executable and review table and column privileges with `auction-preflight.sql`. Use the private SQL role to confirm `finalized_at`, result and unsold counts, winner prices, and event deduplication when a close has occurred.
- Use a Vercel preview configured against an approved isolated Supabase test project for writes. Confirm the deploy includes Anum's catalog/bid UI and matches the migrated API. Check publishable environment config, the preview's Auth callback URLs, and whether the price and schedule refresh on submission and phase changes. Exercise the five cases in [bidding verification](bidding-verification.md) with two real test-account sessions and a sacrificial listing. Include ties, counterbids, deadline rejection before results appear, closed-state refresh, and no maximum or bidder identity in anonymous responses.
- Verify the shared website URL and target project with Chris before shared tests. Repeat read-only smoke checks there. Bidding smoke tests create real rows and require approval and a cleanup plan. Leave the actual event dates and catalog untouched by timing fixtures. The currently inspected catalog has display-only item cards and no bid form or countdown, so end-to-end bidding requires Anum's merged implementation or preview.

## Recovery

If the job fails or is delayed, bid cutoff still applies. Inspect job history and bid/result consistency. After approval, use `select auction_internal.finalize_auction();` as the trusted owner to retry. Running the function after a successful close returns `false`. To pause polling, use `select cron.unschedule('new-horizons-auction-finalize');` after verifying the job name. Unscheduling does not remove results or events. [Supabase Cron quickstart](https://supabase.com/docs/guides/cron/quickstart)

A failed migration rolls back its own transaction. When the first file has committed and the second fails, inspect and resolve the cause before retrying the second. After timing enforcement is active, fix defects with a new migration and retain listings, bids, maxima, results, and outbox rows. Restoring the historical proxy function removes timing enforcement and can reopen bidding, so reserve such a rollback for an approved maintenance window with writes controlled and the schedule accounted for. If results or events were already committed, coordinate payment and notification reconciliation before changing them.
