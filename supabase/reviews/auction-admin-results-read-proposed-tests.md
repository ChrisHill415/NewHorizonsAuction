# Proposed admin auction-results RPC test plan

These tests are for a disposable, isolated Supabase/PostgreSQL database only.
Do not run them against the shared auction. Apply the review-only SQL proposal
there first, then prepare fixture users, one approved admin, one non-admin,
and two finalized test cycles. The isolated database tooling is unavailable
in the current environment, so these checks are documented but must be run
before the proposal can be considered database-verified or applied.

- One finalized cycle containing a sold item with a known winning bidder and
  final price plus an unsold item with null winner and null final price.
- A second finalized cycle with a different result, to verify cycle scoping.
- One unfinalized cycle with no results.

Use the isolated fixture's actual UUIDs in the calls below. Never seed or
select `bidder_max_bids.max_amount` for this test.

The unit evidence from shared `main` is:

- The current `public.items` admin form accepts dollar values and its API
  stores the numeric dollar amount without multiplying by 100.
- The current item detail page passes `minimum_bid` and `bid_increment` to
  `ItemBidBox`; the active bid UI calls `supabase.rpc("place_bid", {
  p_item_id, p_amount })` directly with the parsed dollar amount. It does not
  call a bid API or convert the amount to cents.
- The current `public.place_bid` database routine compares submitted amounts
  directly with `public.items.minimum_bid` and `bid_increment`, then stores
  that amount in `public.bids`.
- `auction_internal.finalize_auction()` copies the top
  `public.bids.amount` directly into `auction_internal.results.final_price`.
- The existing bidder-results RPC multiplies `result.final_price` by 100 for
  the UI's cents-based money formatter.
- Existing lifecycle SQL tests assert a stored result value of `100` without
  a cents conversion.

This makes `auction_internal.results.final_price` a USD dollar amount (for
example, `123.45`), not integer cents. This code-level trace is not a
substitute for the isolated fixture execution required below.

## 1. Review function signature and grants

```sql
select p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       pg_get_function_result(p.oid) as result,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'admin_auction_results';
```

Expected: one `SECURITY DEFINER` function, `search_path` set to the empty
string, execute denied to anon/service_role and granted to authenticated.
Its exact six result fields must be `auction_id`, `item_id`, `item_title`,
`winning_bidder_id`, `winner_display_name`, and `final_price`.

## 2. Verify table and schema access remains closed

```sql
select has_schema_privilege('anon', 'auction_internal', 'USAGE') as anon_internal_usage,
       has_schema_privilege('authenticated', 'auction_internal', 'USAGE') as authenticated_internal_usage,
       has_schema_privilege('service_role', 'auction_internal', 'USAGE') as service_internal_usage,
       has_table_privilege('anon', 'auction_internal.results', 'SELECT') as anon_results_select,
       has_table_privilege('authenticated', 'auction_internal.results', 'SELECT') as authenticated_results_select,
       has_table_privilege('service_role', 'auction_internal.results', 'SELECT') as service_results_select,
       has_table_privilege('authenticated', 'auth.users', 'SELECT') as authenticated_auth_users_select;
```

Expected: the proposal grants no schema/table access and changes no existing
table privileges. Compare this output with the isolated database's baseline;
do not apply extra grants to make the test pass.

## 3. Approved-admin read includes sold and unsold items

In the isolated SQL Editor session, substitute the approved fixture user and
finalized cycle UUIDs below:

```sql
begin;
select set_config('request.jwt.claim.sub', '<approved-admin-user-uuid>', true);
select * from public.admin_auction_results('<finalized-cycle-uuid>');
rollback;
```

Expected: only that cycle's finalized rows. The sold fixture returns its item
title, bidder UUID, optional metadata display name (or the generic `Winner`
label), and known `final_price` unchanged in USD dollars. Use a known-price
fixture in the disposable database's existing lifecycle test harness:

1. Prepare a published test item using that harness's normal fixture setup,
   with `minimum_bid = 123.45` and a valid `bid_increment`. Use a test bidder
   and an open test auction cycle.
2. With the test bidder's JWT claim set, invoke the exact active-flow RPC:

   ```sql
   select public.place_bid('<test-item-uuid>'::uuid, 123.45);
   ```

3. Before test-only finalization, verify the item minimum and persisted public
   bid amount are both `123.45`. Finalize only the disposable test cycle
   using the existing lifecycle test harness; do not call a finalizer in the
   shared/live database.
4. Verify the finalized result and approved-admin reader both return
   `123.45`, without scaling:

   ```sql
   select final_price
   from auction_internal.results
   where auction_id = '<finalized-cycle-uuid>'
     and item_id = '<test-item-uuid>';

   select final_price
   from public.admin_auction_results('<finalized-cycle-uuid>')
   where item_id = '<test-item-uuid>';
   ```

5. In the isolated app connected to that test database, verify the rendered
   amount is `$123.45`.

Do not use a cents-valued `12345` fixture for this
`public.items` / `public.bids` results source. The unsold fixture has
`winning_bidder_id IS NULL`, `winner_display_name IS NULL`, and
`final_price IS NULL`. No private maximum amount, email, access token,
password, or other Auth column appears in the return shape.

## 4. Explicit cycle scoping

Call the function with the second finalized cycle UUID using the same
approved-admin claim. Verify every returned `auction_id` equals that UUID and
the rows/amounts match only that cycle. It must not return rows from the
first/current cycle implicitly. For a finalized current cycle, verify that
the requested ID equals `auction_internal.current_auction_id()` and that its
`public.auction_settings.finalized_at` is non-null. The current-cycle gate
must bind to this exact ID, not merely any row where `reset_at IS NULL`.

## 5. Reject missing, unknown, and unfinalized cycles

With an approved-admin claim, each call must fail closed (no result rows):

```sql
select * from public.admin_auction_results(null);
select * from public.admin_auction_results('<unknown-cycle-uuid>');
select * from public.admin_auction_results('<unfinalized-cycle-uuid>');
```

Expected: null produces a validation error (`22023`); unknown and unfinalized
cycles fail with the documented conflict (`PT409`). The RPC must not invoke
any finalizer or change cycle/schedule state.

## 6. Reject a non-admin even when authenticated

Use a real non-admin fixture user UUID:

```sql
begin;
select set_config('request.jwt.claim.sub', '<non-admin-user-uuid>', true);
select * from public.admin_auction_results('<finalized-cycle-uuid>');
rollback;
```

Expected: permission denied (`42501`) and no rows. Also verify the
application API continues to perform its independent approved-admin check
before calling this RPC.

## 7. Repeat after cycle archival

After a test-only reset archives the first finalized fixture cycle, request
that archived cycle's UUID again. Verify results remain tied to that explicit
archived cycle and the new current cycle's rows are not mixed in. Do not run
reset or finalization tests against the live auction.

## 8. Behavior preservation

Compare bidding, finalization, reset, and payment routine definitions and
privileges against the isolated database baseline before and after applying
the proposal. They must be unchanged. The proposal adds one read function
only; it does not write results, finalize a cycle, add payment state, or
change existing routines.

This entire test plan remains unexecuted because no isolated PostgreSQL or
Supabase runtime/connection is available in the current environment. The
proposed SQL remains unapplied; do not treat source inspection or the
documented fixture steps as runtime verification.
