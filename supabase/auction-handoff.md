# Milestone handoff

## Group chat draft

> The site has one auction schedule and reuses the same listings. After results are finalized, an approved admin can confirm a reset and enter the next dates. Bids, maxima, awards, and outbox events remain associated with their original auction for reconciliation. Anum can use `get_bid_history` to display public price changes and timestamps. Both local load profiles passed, and the end-to-end SQL test verified two auctions on the same listing with separate winners and prices. Jennifer's admin UI and payment integration and Chris's email worker can use the auction ID to match old awards and events.

## GitHub PR draft

**Title**

Add reusable auction reset and public bid history

**Description**

- Keep the previously deployed bidding and proxy migrations intact. Revise the two pending lifecycle migrations to enforce one schedule, finalize results and events atomically, and let approved admins reset only a confirmed finalized auction.
- Preserve users, admin memberships, and listings. Retain each auction's bids, private maxima, results, and outbox entries under its original auction ID. Keep payment references valid and leave external ledgers intact.
- Keep the existing bid and price RPC signatures. Add the current auction ID to the public window and add `get_bid_history` for published listings, with amounts and timestamps only and one entry per public price.
- PostgreSQL 17.12 passed original amount, proxy, concurrency, upgrade, lifecycle, and access checks. Added tests cover authorization, invalid confirmation and dates, rollback, concurrent resets, bids waiting across reset, pending events, payment references, and a second auction with a new winner. The 24-client and 32-client profiles passed 320 and 640 timed attempts respectively, plus deadline races. Lint and TypeScript checks passed.
- Before rollout, verify the shared approved-admin membership key, reconcile award and payment references with Jennifer, and agree on pending notification handling with Chris. The admin reset UI and Anum's bid history UI need integration. Shared staging, production migration, and Cron activation are pending.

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
- [x] Implement and test finalized-auction reset with typed confirmation, configurable dates, preserved records, and a second auction on the same catalog.
- [x] Add and document anonymized public history for Anum. Verify that private maximum raises and unpublished items produce no additional visible history.
- [x] Review Jennifer's local admin draft and document the reset, award, and payment contracts.
- [ ] Confirm auction dates, canonical settings, publication/withdrawal policy, and payment integration with Jennifer.
- [ ] Verify shared admin membership ownership and write controls. Wire the approved reset flow and bid history into the frontend.
- [ ] Obtain shared rollout and separate Cron approvals. Rehearse in staging, deploy, and verify the Data API and job history.
- [ ] Agree on delivery, email preferences, and authorized My Bids access with Chris. Test the worker against a fake provider before enabling delivery.
- [ ] Run the December 1 joint load test on an approved target. Verify the shared frontend and end-to-end demo flow before December 4.
