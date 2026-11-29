# Auction integration for Chris and Jennifer

## Chris · My Bids and email

The checked branch uses Supabase Auth for registration and password recovery. The checked GitHub branches contain no auction email worker or My Bids data access. The bid RPC records a public price and resulting leader. `bids.bidder_id` identifies that leader. A user can submit an accepted maximum and still have no public row in their name. Use `bidder_max_bids` as the source of item participation and current maximum for My Bids. Agree on whether to show the caller's own maximum and current lead. A future caller-scoped RPC should derive bidder identity from `auth.uid()`, return only their participation plus approved display fields, and leave browser table grants revoked. Historical submissions would require a separate submission log.

The database inserts durable rows into `auction_internal.notification_events` in the same transaction as the bid or final close. The contract is `event_key`, `event_type`, `item_id`, `recipient_id`, `public_price`, and `created_at`.

| Event | When created | Recipient and data | Idempotency key |
| --- | --- | --- | --- |
| `outbid` | An accepted maximum moves the lead from one bidder to another | Previous leader, item ID, and current public price | `outbid:<resulting-public-bid-uuid>` |
| `winner` | The auction is finalized and the item has a winner | Winner, item ID, and final public price | `winner:<item-uuid>` |

A first bid, a successful automatic defense, a tie that leaves the same leader, and a rejected or rolled-back submission produce no outbid row. Winner events are created only for sold items. The outbox stores no email address, private maximum, or competing bidder data. Resolve the recipient's email from trusted Auth/profile data on the server and apply the team's email preferences and delivery policy.

Agree on the provider, sender identity, eligibility/preferences, and a narrow server-only database interface before enabling delivery. Keep the schema unexposed. A worker should claim rows with a durable lease (`FOR UPDATE SKIP LOCKED` plus a claim record), commit the claim, send, and record delivery with a uniqueness constraint on `event_key`. Use the same key for every retry at the provider, including after an ambiguous timeout. If the provider cannot deduplicate across the retry window, reconcile ambiguous sends against provider records before retrying. Use bounded backoff and monitor failed and expired leases. The event primary key prevents duplicate producer rows. Worker and provider idempotency cover delivery.

Before sending an older outbid event, check the current auction phase and leader on the server. Suppress it if the auction has closed, the recipient has regained the lead, or a newer outbid event supersedes it. Confirm winner events against finalized results. Decide whether to suppress the historical outbid backlog when enabling the worker. Test with a fake provider and dummy recipients, including duplicate claims, provider timeout after acceptance, stale outbid, and one winner event per sold item.

## Jennifer · schedule, results, and payment

The checked admin form accepts local Eastern times and its `easternDateTimeToUtc` function rejects ambiguous and nonexistent wall times. Reuse that conversion and send absolute ISO 8601 instants. Store a single `public.auction_settings` row with `id = 1`, `starts_at`, and `ends_at`, through a trusted server path that checks admin authorization. There is no persisted schedule in the checked form. Confirm the actual live `approved_admins` membership contract and any existing schedule or results storage before wiring it. The form's auction name remains an admin concern.

`get_auction_window()` reports bidding phase. `finalized_at` tells the admin UI whether results are ready. Use `auction_internal.results` behind an authorized server-side interface if it fits the admin design. An item with both winner and final price null is unsold. Link successful payment tracking to `item_id` and use `final_price` as the amount due. Keep payment state in Jennifer's existing design and leave the result snapshot intact. Use approved bidder data to resolve `winning_bidder_id` when an admin needs contact details.

The finalizer takes one snapshot of items with `status = 'published'` after the deadline and after in-flight bids finish. Finalization leaves catalog status untouched. Confirm the publication and withdrawal rule with Jennifer before enabling the job, and coordinate a catalog freeze at the deadline so a delayed run sees the intended roster. If published items with active bids can be withdrawn or if catalog edits need to continue across the deadline, agree on a persisted eligibility rule before rollout. Schedule configuration, catalog edits, and operator SQL should take the schedule lock before item locks whenever they need both.
