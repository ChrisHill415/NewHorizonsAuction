# Milestone handoff

## Group chat draft

> The bidding schema now has `items` for listings, `bids` for the public leader and price, and `bidder_max_bids` for each bidder's private maximum. The lifecycle adds one global schedule and private results and notification events. Anum can use `place_bid`, `get_bid_price`, and `get_auction_window`. Chris can use the private participation records for My Bids through a caller-scoped endpoint. Jennifer's results can use the final public price as the payment amount. Proxy, closed-auction, and concurrency checks passed locally. Shared rollout, scheduler activation, and Vercel verification are pending.

## GitHub PR draft

**Title**

Enforce auction timing and finalize proxy bidding results

**Description**

- Include the existing manual bidding and proxy migrations as the repository baseline. Add two lifecycle migrations for a global schedule, database-side deadline checks, private results, and durable notification events.
- Preserve the existing bid and price RPC contracts. Expose a public schedule RPC. Close idempotently, using ranked maxima to select winners and the recorded public price for payment.
- Add a disposable PostgreSQL runner and tests for proxy compatibility, upgrade from the old schema, lock-delayed bids, simultaneous finalizers, notification events, and API-role access. Add a separate, opt-in Supabase Cron setup and deployment preflight.
- PostgreSQL 17.12 passed the original amount checks, both 15-case proxy runs, the original two-session test, and the lifecycle suite. The 24-client and 32-client profiles exercised 320 and 640 timed attempts respectively, each followed by a deadline race. Lint and TypeScript checks passed.
- Shared release review needs the approved dates, Jennifer's schedule and roster confirmation, privileged schema and cleanup checks, and separate scheduler approval. The Vercel preview needs Anum's integration. Chris's worker and My Bids access remain follow-up work.

I learned how PostgreSQL wall-clock checks behave after row and foreign-key lock waits.

I learned how to make proxy results and notification events commit atomically.

**Repository workflow**

The current branch is `feature/bidding-functionality`. Its `origin` is `ChrisHill415/NewHorizonsAuction`; the verified upstream base was `origin/main` at `07dd757`. After Alex's review and approval, use Alex's fork as the push remote and target the upstream `main` from the fork branch. Copy the description above into the PR. Exclude `.env.local`, `bidding-test.mjs`, recordings, and `.DS_Store`.

## Milestone 1 · November 25

- [x] Preserve the initial bidding and proxy migrations and document the catalog, public bids, private maxima, and access rules.
- [x] Prepare the group chat draft, Anum's API guide, and GitHub PR description.
- [x] Execute the five acceptance cases locally, including rejection of a bid on a published item after the deadline while close was pending.
- [ ] Confirm private cleanup and live schema details using trusted shared SQL.
- [ ] Approve the fork branch push and upstream PR.
- [ ] Run the Vercel preview checks after the bidding UI and target environment are ready.

## Milestone 2 · December 2

- [x] Implement and locally test the global Eastern Time schedule, database cutoff, safe missing/invalid settings, and lock waits.
- [x] Implement and locally test idempotent closing, ranked winners, final public prices, and unsold results.
- [x] Produce and test durable outbid/winner events and document the My Bids and email contracts.
- [x] Prepare Supabase Cron configuration and rollout/recovery steps.
- [x] Complete isolated local load testing for ties, contention, simultaneous raises, and deadline races.
- [ ] Confirm auction dates, canonical settings, publication/withdrawal policy, and payment integration with Jennifer.
- [ ] Obtain shared rollout and separate Cron approvals. Rehearse in staging, deploy, and verify the Data API and job history.
- [ ] Agree on delivery, email preferences, and authorized My Bids access with Chris. Test the worker against a fake provider before enabling delivery.
- [ ] Run the December 1 joint load test on an approved target. Verify the shared frontend and end-to-end demo flow before December 4.
