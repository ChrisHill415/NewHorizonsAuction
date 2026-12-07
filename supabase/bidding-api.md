# Bidding API for Anum

Use the existing Supabase client and the bidder's Auth session. The catalog already filters `items` on `status = 'published'`. Continue using those rows for item metadata, starting minimum, and increment. Use the RPCs for live price, public history, schedule state, and bid submission. [Supabase RPC reference](https://supabase.com/docs/reference/javascript/rpc)

| RPC | Arguments | Auth | Successful `data` |
| --- | --- | --- | --- |
| `place_bid` | `p_item_id` UUID, `p_amount` numeric USD private maximum | Signed-in bidder | UUID string for the resulting public bid record. The RPC derives the submitting bidder from the session. |
| `get_bid_price` | `p_item_id` UUID | Public | `[{ highest_bid: 160 }]` for a published item with activity, `[{ highest_bid: null }]` for an untouched published item, or `[]` for an unknown or unpublished item. |
| `get_catalog_prices` | No arguments | Public | One `{ item_id, highest_bid }` row per published item in the current auction. `highest_bid` is numeric USD or `null`. |
| `get_bid_history` | `p_item_id` UUID | Public | Array of `{ amount, created_at }` rows for the current auction on a published item. Newest first. |
| `get_auction_window` | No arguments | Public | One row with `starts_at`, `ends_at`, `server_now`, `phase`, `finalized_at`, and `auction_id`. Timestamps are absolute instants. The phase is `unconfigured`, `upcoming`, `open`, or `closed`. |

`get_auction_window` is introduced by the lifecycle deployment. `unconfigured` returns null dates and a non-null `server_now`. The window opens at `starts_at` and excludes `ends_at`. `closed` with `finalized_at: null` means bidding has ended and the results job is pending. Use `new Date(ends_at)` and `Intl.DateTimeFormat` with `timeZone: "America/New_York"` for the closing time. The client can use `server_now` to estimate skew and refresh on page focus or at phase boundaries. The database decides whether a bid arrived in time.

`get_bid_history` returns the first recorded timestamp for each public price. An unchanged price after a maximum raise produces no visible history entry. Timestamp ties sort by amount descending. A published item with no bids, an unpublished item, and an unknown item all return `[]`. History stays visible for the current auction after closing and starts empty after reset. Each row contains only the USD amount and its timestamp. The RPC has no argument for requesting an archived auction.

Refresh history and price after a successful submission. When the window's `auction_id` changes, clear cached price, history, pagination, and unsubmitted maximums. Start a new read for the current auction. Separate RPC reads can straddle a reset, so use the refreshed window to discard stale responses. For example, Anum can fetch a page with explicit ordering and an inclusive range.

```ts
const { data, error } = await supabase
  .rpc("get_bid_history", { p_item_id: itemId })
  .order("created_at", { ascending: false })
  .order("amount", { ascending: false })
  .range(offset, offset + 24);
```

Label the bid field **Maximum bid**. When `highest_bid` is null, the minimum submission is `items.minimum_bid`. Otherwise it is `highest_bid + items.bid_increment`. Compute display arithmetic in cents and refresh after submission or a stale minimum error. The same bidder must also exceed their own stored maximum. If the minimum exceeds the provisional $1,000,000 cap, no further bid can be accepted.

An accepted maximum can leave the public price unchanged or let the current leader retain the lead through a counterbid. The returned UUID may identify a public record attributed to another bidder. Use success copy such as “Maximum submitted” and refresh the public price. The authenticated `/api/bids` endpoint provides the caller’s item list and lead status.

## Catalog prices for Anum

The Home and Auctions pages already use this call for initial price reads. The live catalog calls the same RPC from the browser.

```ts
const { data, error } = await supabase.rpc("get_catalog_prices");
// data: [{ item_id: "00000000-0000-0000-0000-000000000411", highest_bid: 310 },
//        { item_id: "00000000-0000-0000-0000-000000000413", highest_bid: null }]
```

The equivalent Data API request is `POST /rest/v1/rpc/get_catalog_prices` with body `{}` and the usual publishable API key or session headers. Key the rows by item ID. Their order is unspecified. Use the item's starting minimum when `highest_bid` is `null`. An empty published catalog returns `[]`. Rows contain only the two documented fields. Closed-auction prices stay visible until reset, when published listings start with `null` for the new cycle. Each response uses one database snapshot.

| Error | Handling |
| --- | --- |
| `PGRST202` (HTTP 404) | Verify the migration in the configured project and refresh the PostgREST schema cache if the signature is stale. Send no RPC arguments. |
| `42501` (HTTP 401 or 403) | Verify the caller role and RPC grants. `anon` and `authenticated` have execute access. |
| Network error, timeout, or unexpected 5xx | Keep the last successful prices and retry on a later refresh. A successful `null` price means the item has no bids in this cycle. |

Prices can change between reads, so keep periodic polling for other bidders' updates with the current UI. The fallback requests one price per displayed item every 15 seconds, or roughly `4 × N` calls per visible client per minute for `N` displayed items. The batch makes one call per refresh, or roughly 12 calls per minute at the existing five-second interval. At the same interval the batch replaces `N` requests with one. The client also refreshes on return to the tab, and a page reload retries the batch path after a previous fallback.

Apply [the catalog migration](migrations/20261206120000_catalog_prices.sql) after both lifecycle migrations. In an isolated Supabase environment, verify that anonymous and signed-in calls return the same two-field shape and every published item fits within the configured Data API row limit. Then confirm in a browser that Home and Auctions use the batch path and that an item without bids shows its starting minimum. [PostgREST error and HTTP mapping](https://docs.postgrest.org/en/stable/references/errors.html)

## Frontend example

```ts
import { supabase } from "@/supabase";

async function readBiddingState(itemId: string) {
  if (!supabase) throw new Error("Bidding is unavailable");

  const [price, window] = await Promise.all([
    supabase.rpc("get_bid_price", { p_item_id: itemId }),
    supabase.rpc("get_auction_window"),
  ]);
  if (price.error) throw price.error;
  if (window.error) throw window.error;

  return {
    available: price.data.length === 1,
    publicPrice: price.data[0]?.highest_bid ?? null,
    window: window.data[0],
  };
}

async function submitMaximum(itemId: string, amountText: string) {
  if (!supabase) throw new Error("Bidding is unavailable");

  const text = amountText.trim();
  const amount = Number(text);
  if (!/^\d+(\.\d{1,2})?$/.test(text) || amount <= 0 || amount > 1_000_000) {
    throw new Error("Enter a positive maximum of up to $1,000,000 in whole cents");
  }

  const { data: bidId, error } = await supabase.rpc("place_bid", {
    p_item_id: itemId,
    p_amount: amount,
  });
  if (error) throw error;
  return bidId as string;
}
```

Handle submission and price refresh separately so a failed refresh can display “Maximum submitted. Price refresh failed.” If a write times out or loses its connection, its outcome may be unknown. Refresh state and avoid an automatic resubmission. A second submission of the same maximum may be rejected even if the first committed.

## Bid errors

`error.code` is a SQLSTATE or a PostgREST code. `22023` covers several conditions, so use the exact message or the documented prefix to map it to UI copy, and handle unknown messages generically. [PostgREST error and HTTP mapping](https://docs.postgrest.org/en/stable/references/errors.html)

| Code | Message | Suggested UI handling |
| --- | --- | --- |
| `42501` | `permission denied for function place_bid` or `Sign in to place a bid` | Prompt for sign-in and refresh expired sessions. |
| `22023` | `Invalid maximum bid amount` | Require a positive whole-cent amount up to $1,000,000. |
| `22023` | `Item is unavailable for bidding` | Refresh the catalog or return to it. |
| `22023` | `Item has invalid bid pricing` | Disable bidding on the listing and report it. |
| `22023` | `Bid must be at least <amount>` | Refresh and show the current minimum. If it exceeds the cap, show that bidding has reached the limit. |
| `22023` | `New maximum must exceed your previous maximum` | Ask for a larger private maximum. |
| `22023` | `Calculated price exceeds winning maximum` | Show a generic failure and report the item for investigation. |
| `PT503` | `Auction schedule is unavailable` | Show a schedule-unavailable state. |
| `PT409` | `Auction has not started` | Refresh the window and show the scheduled opening. |
| `PT409` | `Auction has changed` | Refresh the window, price, and history. Ask the bidder to enter a new maximum for the new auction. |
| `PT410` | `Auction is closed` | Refresh the window and disable submission. |
| `0A000` | `place_bid requires READ COMMITTED isolation` | Report a server configuration error. |
| `22P02` or `PGRST202` | Data API input or RPC resolution error. Message varies. | Check argument names/types or rollout and schema cache status. |

`PT409`, `PT410`, and `PT503` map to HTTP 409, 410, and 503. `42501` maps to 401 for anonymous requests and 403 for authenticated requests. Price and window reads are independent and can reflect slightly different snapshots under concurrent traffic. [PostgREST error and HTTP mapping](https://docs.postgrest.org/en/stable/references/errors.html)

## Reset API for Jennifer

Call `reset_auction` with the approved admin's authenticated Supabase session. Offer the action when `get_auction_window()` reports a non-null `finalized_at`. Show the current auction and proposed dates, explain that public bidding activity will start empty while prior records are retained, and require the admin to type `RESET AUCTION`. Pass the same auction ID they reviewed when confirming. [Payment and delivery integration](auction-integration.md)

```ts
const { data: newAuctionId, error } = await supabase.rpc("reset_auction", {
  p_expected_auction_id: window.auction_id,
  p_starts_at: startsAtIso,
  p_ends_at: endsAtIso,
  p_confirmation: typedConfirmation,
});
```

Send ISO 8601 timestamps with UTC or explicit offsets. The start must be in the future when the reset executes, and the end must be later than the start. A successful call returns the new auction ID and an updated window will report `upcoming` until the new start. If a request times out, reread the window and compare its auction ID with the confirmed ID before asking the admin to retry. An old confirmation cannot reset a later auction.

| Code | Message | Admin UI handling |
| --- | --- | --- |
| `42501` | `permission denied for function reset_auction` or `Approved admin required` | Require a valid approved admin session. |
| `22023` | `Reset requires confirmation and the current auction ID` | Load the finalized window and require the exact confirmation again. |
| `22023` | `New auction must have a finite future start and later end` | Prompt for valid dates. |
| `PT409` | `Auction has changed` or `Only a finalized auction can be reset` | Refresh the current window and its finalization status. |
| `PT503` | `Auction schedule is unavailable` | Show that the first schedule needs setup. |
| `0A000` | `reset_auction requires READ COMMITTED isolation` | Report a server configuration error. |

## My Bids

Apply `20261201130000_my_bids.sql` before deploying the My Bids update. It adds the service-role-only `auction_bidder_items(p_bidder_id)` RPC. `/api/bids` verifies the bearer session and supplies the verified user ID; browser-supplied bidder IDs are ignored.

The response contains one entry per item with a private maximum in the current auction, including submissions immediately outbid by proxy bidding. `amount` is the caller’s latest maximum and `current_bid` is the public price, both in cents for the account UI. Entries sort by the latest maximum update. Leader status uses maximum ranking and tie priority. The global auction schedule determines closing, and finalized results determine wins. `order_id` is null because this auction lifecycle does not create legacy orders. Prior cycles remain stored but do not appear after reset.
