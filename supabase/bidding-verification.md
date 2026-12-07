# Bidding verification

## Repeat locally

Run from the repository root with Bash, Python 3, and PostgreSQL tooling on PATH.

```bash
bash supabase/tests/run_local_tests.sh
bash supabase/tests/run_local_tests.sh sql
bash supabase/tests/run_local_tests.sh all --pairs 256 --contenders 128 --workers 48
```

The runner starts a fresh socket-only PostgreSQL cluster in a private temporary directory, creates separate disposable databases, seeds mock Auth, and deletes that cluster afterward. A fresh cluster isolates cluster-wide roles. The runner ignores inherited PostgreSQL connection settings and uses its own socket. The previous local cluster on port 55432 was stopped and was left untouched. macOS sandboxed shells may deny PostgreSQL shared memory. Run the test command in a local shell with permission to start PostgreSQL.

## Five acceptance cases

| Case | Test | Verified outcome |
| --- | --- | --- |
| Valid bid | Signed-in bidder A submits a $250 maximum on a published $100 item | UUID returned, public price $100, private maximum $250 |
| Too low | Signed-in bidder submits $99.99 on a fresh $100 item or trails a current minimum after competing bids | `22023`, `Bid must be at least <amount>`, and bidding state unchanged |
| Auction closed | Signed-in bidder submits after the configured end while finalization is pending | `PT410`, `Auction is closed`, no public price, maximum, or event change |
| Signed out | Anonymous caller invokes `place_bid` | `42501` and no bid |
| Simultaneous bids | A's $250 submission holds the lock while B submits $300 | Both accepted, two maxima preserved, B leads at $260 |

## Executed on PostgreSQL 17.12

- Original amount validation and storage regression passed. All 15 proxy checks passed on the historical baseline and again with the lifecycle migrations. The original two-session proxy concurrency test also passed.
- The upgrade test preserved an existing published listing, public bid ID and price, and private maximum. The existing price appeared in public history and no schedule or historical notification rows were created.
- Lifecycle checks covered missing and invalid settings, Eastern Time offsets, upcoming/open/closed phases, rejection with finalization pending, proxy defense and outbid events, tie priority, final public price, unsold items, idempotent closing, and RLS/function grants.
- The deadline race started requests before close and held one behind an item lock and another behind a foreign-key lock through the deadline. Both returned `PT410` and their writes rolled back. A bid accepted just before close was included even though its transaction committed later. Two simultaneous finalizers produced one set of results and one winner notification per sold item.
- Reset checks covered anonymous and non-admin members, forged role metadata, roster writes, exact confirmation, stale auction ID, invalid dates, active and unfinalized windows, and a database failure during reset. An award and bid with a payment reference and both pending event types survived. The same listing reopened, accepted bids, and closed with a different winner and its own winner event.
- Public history showed timestamps and public price changes only. Identical prices, draft items with recorded bids, and archived prices were excluded. The concurrent test held an active bid while reset waited, then raced two resets and an old-cycle bid. One reset committed and the queued bid was rejected even after the new window opened. A fresh request succeeded.
- `npm run lint` and `npx --no-install tsc --noEmit --incremental false` passed.

### Last-minute load measurements

Executed on local macOS with PostgreSQL 17.12 and mock Auth. The hot-item and multi-item bursts started inside the final five seconds. The default 24-client profile finished both bursts 4.36 seconds before close. The 48-client profile finished 3.55 seconds before close. A separate race started in the final second of the same window. Each timed request launched `psql` and opened a Unix socket. Throughput uses the full burst duration, and request latency starts when a worker begins the attempt.

| Clients | Workload | Attempts | Accepted | Expected rejections | Unexpected failures | Attempts/s | Mean | p95 | Max |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 24 | One item | 64 | 1 | 63 below minimum | 0 | 465.2 | 26.5 ms | 58.1 ms | 73.7 ms |
| 24 | Raises across 128 items | 256 | 256 | 0 | 0 | 514.7 | 45.0 ms | 90.0 ms | 133.0 ms |
| 24 | Two items after close | 48 | 0 | 48 closed | 0 | 416.0 | 25.2 ms | 42.2 ms | 49.3 ms |
| 48 | One item | 128 | 1 | 127 below minimum | 0 | 400.2 | 43.1 ms | 106.3 ms | 130.9 ms |
| 48 | Raises across 256 items | 512 | 512 | 0 | 0 | 455.1 | 92.7 ms | 225.4 ms | 405.8 ms |
| 48 | Two items after close | 96 | 0 | 96 closed | 0 | 482.9 | 26.3 ms | 48.6 ms | 73.7 ms |

The hot item preserved the first established $1,000 maximum as the winner and closed at $1,000. Each paired item retained both $500 raises, used the first established $500 maximum to break the tie, and closed at $500. The final-second bid remained eligible after its transaction committed past close. An item-lock waiter and a foreign-key-lock waiter each rolled back with `PT410`. One of two concurrent finalizers wrote a single result and matching winner event per sold item. The post-close burst produced no new bids, maxima, or outbid events.

PostgreSQL showed that same-item bids serialize on the item row and that finalization waits for in-flight bid transactions. Pre-close p95 rose in the larger profile, which also doubled the workload. The timings include local process and connection overhead, and the runs do not isolate its share of the latency or establish production capacity. Measure HTTP, connection pooling, and the deployment path separately in an approved isolated environment.

The catalog checks in the same suite passed for anonymous and authenticated callers, denied service-role execution, excluded a draft with recorded activity, matched individual prices, returned `null` for untouched items, and verified that prices reset and reflect new-cycle bids while prior data survives.

### Historical load measurements

The default run used 24 concurrent clients on a local macOS machine. It attempted 320 timed requests after seeding 257 public records. A second profile used 32 clients and 640 timed requests after seeding 513 public records. Each profile ran three additional requests around the deadline.

| Workload | Attempts | Accepted | Expected rejections | Attempts/s | Median | p95 | Max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| One hot item, equal $1,000 maxima | 64 | 1 | 63 | 580.1 | 21.3 ms | 40.6 ms | 48.1 ms |
| Two simultaneous increases on each of 128 items | 256 | 256 | 0 | 586.7 | 36.4 ms | 68.4 ms | 118.4 ms |
| One hot item, 32-client run | 128 | 1 | 127 | 603.3 | 25.7 ms | 59.8 ms | 76.2 ms |
| Two simultaneous increases on each of 256 items | 512 | 512 | 0 | 575.6 | 49.2 ms | 111.4 ms | 176.5 ms |

The hot item kept its original leader, retained exactly two maxima, and closed at $1,000. The paired items kept both $500 raises, the first established $500 won, and each closed at $500. The checks found no lost maximum, price decrease, wrong winner, unexpected rejection, lock timeout, or deadlock. Times include launching `psql` and opening a Unix socket. Run-to-run variance is expected. These timings describe this local profile with mock authentication. HTTP, PostgREST, external connections, Vercel, Cron, and email delivery require separate verification.

## Shared evidence

Alex reported the historical live amount and proxy verification. Earlier read-only checks confirmed the published catalog and `get_bid_price` were reachable and anonymous reads of `bids`, `bidder_max_bids`, and `approved_admins` were denied. This reset and history pass ran entirely on local PostgreSQL. Privileged cleanup verification and the live schema inventory are pending.

Shared lifecycle deployment, scheduler execution, closed-auction behavior through PostgREST, the Vercel website, and the joint load test are pending. See [shared rollout](auction-deployment.md).
