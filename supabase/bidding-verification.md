# Bidding verification

## Repeat locally

Run from the repository root with Bash, Python 3, and PostgreSQL tooling on PATH.

```bash
bash supabase/tests/run_local_tests.sh
bash supabase/tests/run_local_tests.sh sql
bash supabase/tests/run_local_tests.sh all --pairs 128 --contenders 64 --workers 24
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
- The upgrade test preserved an existing published listing, public price, and private maximum. It created no schedule or historical notification rows.
- Lifecycle checks covered missing and invalid settings, Eastern Time offsets, upcoming/open/closed phases, rejection with finalization pending, proxy defense and outbid events, tie priority, final public price, unsold items, idempotent closing, and RLS/function grants.
- The deadline race started requests before close and held one behind an item lock and another behind a foreign-key lock through the deadline. Both returned `PT410` and their writes rolled back. A bid accepted just before close was included even though its transaction committed later. Two simultaneous finalizers produced one set of results and one winner notification per sold item.
- `npm run lint` and `npx --no-install tsc --noEmit --incremental false` passed.

### Load measurements

The default run used 24 concurrent clients on a local macOS machine. It attempted 320 timed requests after seeding 257 public records. A second profile used 32 clients and 640 timed requests after seeding 513 public records. Each profile ran three additional requests around the deadline.

| Workload | Attempts | Accepted | Expected rejections | Attempts/s | Median | p95 | Max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| One hot item, equal $1,000 maxima | 64 | 1 | 63 | 570.0 | 18.7 ms | 34.2 ms | 41.9 ms |
| Two simultaneous increases on each of 128 items | 256 | 256 | 0 | 580.5 | 34.4 ms | 71.2 ms | 143.5 ms |
| One hot item, 32-client run | 128 | 1 | 127 | 576.8 | 26.7 ms | 58.2 ms | 93.2 ms |
| Two simultaneous increases on each of 256 items | 512 | 512 | 0 | 535.8 | 50.8 ms | 116.3 ms | 199.5 ms |

The hot item kept its original leader, retained exactly two maxima, and closed at $1,000. The paired items kept both $500 raises, the first established $500 won, and each closed at $500. The checks found no lost maximum, price decrease, wrong winner, unexpected rejection, lock timeout, or deadlock. Times include launching `psql` and opening a Unix socket. Run-to-run variance is expected. These timings describe this local profile with mock authentication. HTTP, PostgREST, external connections, Vercel, Cron, and email delivery require separate verification.

## Shared evidence

The historical live amount/proxy verification was reported by Alex. This pass made read-only calls with the publishable key. The published catalog and `get_bid_price` were reachable. Anonymous direct reads of `bids`, `bidder_max_bids`, and `approved_admins` were denied. The known test listing returned no rows from either public endpoint. Privileged cleanup verification is pending. The Data API did not expose `auction_settings`; use the privileged preflight to confirm the database inventory.

Shared lifecycle deployment, scheduler execution, closed-auction behavior through PostgREST, the Vercel website, and the joint load test are pending. See [shared rollout](auction-deployment.md).
