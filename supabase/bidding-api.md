# Bidding API for Anum

Use the existing Supabase client and the bidder's Auth session. The catalog already filters `items` on `status = 'published'`. Continue using those rows for item metadata, starting minimum, and increment. Use the RPCs for live price, schedule state, and bid submission. [Supabase RPC reference](https://supabase.com/docs/reference/javascript/rpc)

| RPC | Arguments | Auth | Successful `data` |
| --- | --- | --- | --- |
| `place_bid` | `p_item_id` UUID, `p_amount` numeric USD private maximum | Signed-in bidder | UUID string for the resulting public bid record. The RPC derives the submitting bidder from the session. |
| `get_bid_price` | `p_item_id` UUID | Public | `[{ highest_bid: 160 }]` for a published item with activity, `[{ highest_bid: null }]` for an untouched published item, or `[]` for an unknown or unpublished item. |
| `get_auction_window` | No arguments | Public | One row with `starts_at`, `ends_at`, `server_now`, `phase`, and `finalized_at`. Timestamps are absolute instants. The phase is `unconfigured`, `upcoming`, `open`, or `closed`. |

`get_auction_window` is introduced by the lifecycle deployment. `unconfigured` returns null dates and a non-null `server_now`. The window opens at `starts_at` and excludes `ends_at`. `closed` with `finalized_at: null` means bidding has ended and the results job is pending. Use `new Date(ends_at)` and `Intl.DateTimeFormat` with `timeZone: "America/New_York"` for the closing time. The client can use `server_now` to estimate skew and refresh on page focus or at phase boundaries. The database decides whether a bid arrived in time.

Label the bid field **Maximum bid**. When `highest_bid` is null, the minimum submission is `items.minimum_bid`. Otherwise it is `highest_bid + items.bid_increment`. Compute display arithmetic in cents and refresh after submission or a stale minimum error. The same bidder must also exceed their own stored maximum. If the minimum exceeds the provisional $1,000,000 cap, no further bid can be accepted.

An accepted maximum can leave the public price unchanged or let the current leader retain the lead through a counterbid. The returned UUID may identify a public record attributed to another bidder. Use success copy such as “Maximum submitted” and refresh the public price. A personalized lead indicator requires an authenticated caller-specific endpoint agreed with Chris.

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
| `PT410` | `Auction is closed` | Refresh the window and disable submission. |
| `0A000` | `place_bid requires READ COMMITTED isolation` | Report a server configuration error. |
| `22P02` or `PGRST202` | Data API input or RPC resolution error. Message varies. | Check argument names/types or rollout and schema cache status. |

`PT409`, `PT410`, and `PT503` map to HTTP 409, 410, and 503. `42501` maps to 401 for anonymous requests and 403 for authenticated requests. Price and window reads are independent and can reflect slightly different snapshots under concurrent traffic. [PostgREST error and HTTP mapping](https://docs.postgrest.org/en/stable/references/errors.html)
