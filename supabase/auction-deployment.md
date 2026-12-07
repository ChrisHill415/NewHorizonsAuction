# Shared Supabase rollout

The two November lifecycle migrations cover timing, finalization, reusable-auction reset, and public history. They have been exercised on local PostgreSQL. Shared Supabase currently has the previously reported manual bidding and proxy deployments. Deployment requires approval for database changes. Cron activation requires separate approval.

## Read-only preflight

1. Confirm the shared project and target environment with the team. Under a trusted SQL role, check the actual `items.status` and price column types, `items` and Auth UUID keys, RPC signatures and owners, RLS and grants, and admin schedule, results, and payment relations. Confirm that `auction_internal` is absent before applying the new schema and remains outside exposed Data API schemas afterward. Check for existing lifecycle objects under other names and adapt the migration to the canonical schedule if found. [Preflight SQL](ops/auction-preflight.sql)
2. Compare `pg_get_functiondef('public.place_bid(uuid,numeric)'::regprocedure)` and `pg_get_functiondef('public.get_bid_price(uuid)'::regprocedure)` to the local baseline. Use the same trusted owner for both lifecycle migrations and the existing definer RPCs, whose owners are preserved when their definitions are replaced. Confirm that this role can read and lock the admin roster and that the scheduler role can access the underlying relations. Verify both prior migrations by their applied definitions. Check both versions in `supabase_migrations.schema_migrations` if the relation exists.
3. Check for leftover fixture data by exact UUIDs from the previous testing record. The known test item returned zero rows through both public endpoints. Use privileged counts of `items.id`, `bids.item_id`, and `bidder_max_bids.item_id` to include unpublished and private rows. If the prior test accounts' IDs are available, verify bid rows and Auth users only for those IDs. Review any remnants with the owner before cleanup. Keep identifiers and credentials out of PR text.
4. Audit existing bid consistency using counts. Per item, compare the highest public price to the winning ranked maximum and confirm the bidder on that public record matches the first row ordered by `max_amount DESC, priority_order ASC`. Check that public rows and maxima both exist for items with activity, that tied maxima have distinct priority, and whether any items with activity are unpublished. Reconcile discrepancies with the owners before running finalization. Use a private query session so the maximums stay private.
5. Confirm with Jennifer that `public.approved_admins` is the canonical membership table and `user_id` is the Auth UUID. Check that all membership write paths, including definer functions and service endpoints, enforce trusted approval. The migration revokes direct browser writes and rejects residual write grants. Check for integrations that depend on the old maxima primary key or direct service-role table access. Reconcile payment records keyed by item alone to their original award and agree on handling pending notifications before exposing reset in the UI. [Payment and delivery integration](auction-integration.md)
6. Obtain the actual schedule and confirm the publication policy with Jennifer. Preserve schema definitions and use the project's approved backup or recovery process. Rehearse the migrations, full reset cycle, and Cron in an isolated Supabase environment before shared rollout.

## Apply the lifecycle migrations

1. Coordinate a maintenance window before bidding opens, pause write traffic, and use the agreed trusted role. Apply the full schema migration, then the full functions migration. Each file uses a transaction. The first creates private storage and the initial auction ID. The second changes bidding table keys and indexes, associates existing bids and maxima with that ID, and installs the lifecycle RPCs atomically. Its table locks can block traffic while it runs. Until a schedule is stored, bids return `PT503`. [Schema migration](migrations/20261130120000_auction_lifecycle_schema.sql), [functions migration](migrations/20261130121000_auction_lifecycle_functions.sql)
2. Keep the November 18 and November 29 definitions in the PR as the historical baseline. If the team adopts the Supabase CLI, reconcile each manually applied migration in history only after confirming its schema changes. For each verified missing version, `supabase migration repair VERSION --status applied` records history. Review the linked project and migration list first. Inspect a dry run and approve only the intended pending changes. [Supabase CLI migration repair reference](https://supabase.com/docs/reference/cli/supabase-migration-repair)
3. Store the approved dates with explicit offsets or the UTC ISO strings returned by the admin form. Replace the placeholders before executing. Keep the public timing endpoint and any admin UI on this canonical row.

```sql
insert into public.auction_settings (id, starts_at, ends_at)
values (1, '<approved-start-iso-with-offset>'::timestamptz,
           '<approved-end-iso-with-offset>'::timestamptz)
on conflict (id) do nothing
returning starts_at, ends_at;
```

The command should return one row. A zero-row result means an auction schedule already exists. Use the reset RPC for the next auction once the current auction is finalized. Eastern Time changes offsets with daylight saving. An ambiguous `datetime-local` value needs a confirmed absolute instant before writing.

## Reset for the next auction

1. Confirm that the current window has a `finalized_at` timestamp and reconcile the last auction's award and outbox counts. Confirm access to the prior auction's payments and pending winner events using their original auction ID. Review the proposed dates and get the admin's typed confirmation. [Reset API](bidding-api.md#reset-api-for-jennifer)
2. Use an approved admin's authenticated session to submit the confirmed auction ID and the future start and end. If the response is lost, read the current window before retrying. A changed ID means the old confirmation has expired.
3. Verify that the new window reports `upcoming`, listings are still present, and public price and history begin empty. In the trusted SQL session verify the old cycle's archive metadata, awards, outbox entries, and payment links. In an isolated rehearsal, let the new auction open, bid, and finalize it. Check that each auction has the correct winner and a distinct winner event for the same item.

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

- Confirm `get_auction_window()` returns the expected auction ID, timestamps, and phase in the anonymous and authenticated Data API. Verify `get_bid_history` returns only amounts and timestamps, with empty rows for draft items and no duplicate unchanged prices. Verify ordinary bidders cannot call reset successfully. Review table and column privileges with `auction-preflight.sql`. Use the private SQL role to confirm result and unsold counts, winner prices, and event deduplication for the finalized auction ID.
- Use a Vercel preview configured against an approved isolated Supabase test project for writes. Confirm the deploy includes Anum's catalog/bid UI and matches the migrated API. Check publishable environment config, the preview's Auth callback URLs, and whether the price and schedule refresh on submission and phase changes. Exercise the five cases in [bidding verification](bidding-verification.md) with two real test-account sessions and a sacrificial listing. Include ties, counterbids, deadline rejection before results appear, closed-state refresh, and no maximum or bidder identity in anonymous responses.
- Verify the shared website URL and target project with Chris before shared tests. Repeat read-only smoke checks there. Bidding smoke tests create real rows and require approval and a cleanup plan. Leave the actual event dates and catalog untouched by timing fixtures. The currently inspected catalog has display-only item cards and no bid form or countdown, so end-to-end bidding requires Anum's merged implementation or preview.

## Recovery

If the job fails or is delayed, bid cutoff still applies. Inspect job history and bid/result consistency. After approval, use `select auction_internal.finalize_auction();` as the trusted owner to retry. Running the function after a successful close returns `false`. To pause polling, use `select cron.unschedule('new-horizons-auction-finalize');` after verifying the job name. Unscheduling does not remove results or events. [Supabase Cron quickstart](https://supabase.com/docs/guides/cron/quickstart)

A failed migration or reset rolls back its own transaction. When the first migration has committed and the second fails, inspect and resolve the cause before retrying the second. After timing enforcement is active, fix defects with a new migration and retain listings, bids, maxima, results, and outbox rows. The historical proxy function expects the earlier maxima key and omits the auction ID, so any recovery must account for the current schema and cutoff. If results or events were already committed, coordinate payment and notification reconciliation before changing them.
