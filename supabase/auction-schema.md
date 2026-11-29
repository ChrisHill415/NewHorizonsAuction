# Auction database schema

The shared public API confirmed the published catalog columns and denied anonymous reads of `bids`, `bidder_max_bids`, and `approved_admins`. The migration files describe the intended definitions for auction-owned tables. Run the [privileged preflight](auction-deployment.md) to confirm live types, policies, owners, and overlapping features before rollout.

| Relation | Columns and constraints | Access and responsibility |
| --- | --- | --- |
| `public.items` | `id` UUID, `title`, `description`, `retail_value`, `minimum_bid`, `bid_increment`, `image_urls`, `donor_url`, `status`, `category`, `created_at` | Existing catalog and admin relation. The bid RPC requires `status = 'published'` and validates minimum and increment. |
| `public.bids` | `id` UUID PK, `item_id` FK, `bidder_id` FK to Auth, `amount` numeric USD, `created_at` timestamptz. Indexed by item and price, and by bidder. | One record of the resulting leader and public price per accepted submission. RLS enabled and direct browser grants revoked. |
| `public.bidder_max_bids` | PK `(item_id, bidder_id)`, `max_amount` numeric USD, `priority_order` bigint identity, `updated_at` timestamptz. Ranking index `(item_id, max_amount DESC, priority_order ASC)`. | One current maximum per bidder and item. A raise gets a new priority. RLS enabled and direct browser grants revoked. |
| `public.approved_admins` | Existing relation. Confirm the key, policies, and the admin role check with Jennifer. | Existing admin authorization. Lifecycle migrations add no dependency or grant on it. |
| `public.auction_settings` | Singleton `id = 1`, required `starts_at` and `ends_at` timestamptz, nullable `finalized_at` timestamptz. Finite timestamps and `starts_at < ends_at`. | One schedule for the whole catalog. Trusted SQL writes it. Browser reads use `get_auction_window()`. RLS enabled and API-role table grants revoked. |
| `auction_internal.results` | `item_id` UUID PK/FK, nullable `winning_bidder_id` UUID FK to Auth and `final_price` numeric USD. The winner and price are either both present or both null. | One outcome per published item at finalization. The null pair represents an unsold item. Owner-only through the private schema and RLS. |
| `auction_internal.notification_events` | `event_key` text PK, `event_type` (`outbid` or `winner`), `item_id` FK, `recipient_id` FK to Auth, `public_price` numeric USD, `created_at` timestamptz. | Durable notification events produced in the bid or close transaction. Owner-only through the private schema and RLS. |

Amounts are positive, in whole cents, and capped at $1,000,000. Published price stays at the opening minimum with one bidder. With multiple bidders, the calculation is capped by the winner's maximum and uses the runner-up's maximum plus the increment. Equal maximums favor the first established maximum. Retaining the previous public price prevents a price decrease.

`place_bid(uuid, numeric)` remains authenticated-only. `get_bid_price(uuid)` and `get_auction_window()` accept both anonymous and authenticated calls. The public RPCs are `SECURITY DEFINER` with an empty `search_path`. `auction_internal.finalize_auction()` runs with the privileges of the trusted SQL caller. Keep `auction_internal` outside the Data API's exposed schemas.

The lifecycle migrations preserve existing catalog, price, and maximum rows and provision no dates. The design supports one auction and one final result per item. A later auction would need a separate data model for rounds and archival history. Existing and new foreign keys can restrict deleting item and Auth rows with bidding, results, or notification history.
