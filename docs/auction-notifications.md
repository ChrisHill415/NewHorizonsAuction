# Live auction email notifications

The item detail pages use `public.items` and the proxy-bidding `place_bid` RPC.
Their outbid and winner events are stored in `auction_internal.notification_events`.
This delivery integration connects those events to Resend; the older
`auction_items` / `auction_email_jobs` organizer flow is separate.

## Email content

- Outbid: **You've been outbid on [item]**, the public accepted bid, and a link to
  `/items/[id]` to return to bidding. A leader raising their own maximum does not
  trigger an email. Private maximum bids are never included.
- Winner: the item name, final public winning amount, and item link. The email
  includes **PayPal payment link coming soon. We will send payment instructions
  when it is ready.** until a payment URL is configured. There is no placeholder
  checkout button pointing to an invented destination.

Set this server environment variable when the real link is available:

```dotenv
PAYPAL_PAYMENT_URL=https://paypal.me/YOUR_ACCOUNT
```

Leave it empty for now. HTTPS links on `paypal.me`, `www.paypal.me`, `paypal.com`,
or `www.paypal.com` are accepted. With a configured URL, winner emails include a
**Pay with PayPal** button and ask the winner to include the item name in their
payment note. This is a payment link only; payment confirmation remains manual.
Changing this setting affects future sends, not already-delivered emails.

## Deployment

1. Confirm the existing proxy and lifecycle migrations have been deployed:
   `20261118120000_auction_bidding.sql`, `20261129120000_proxy_bidding.sql`,
   `20261130120000_auction_lifecycle_schema.sql`, and
   `20261130121000_auction_lifecycle_functions.sql`. Follow the existing
   [lifecycle rollout](../supabase/auction-deployment.md). Do not replay historical
   migrations against an already-migrated shared database.
2. Apply `supabase/migrations/20261201120000_auction_notification_delivery.sql`
   using the same trusted owner. This adds a queue, an atomic event trigger, and
   two worker RPCs restricted to `service_role`. It does not expose the private
   schema or grant bidders access to email addresses. Only new events are
   enqueued; historical events are not automatically emailed.
3. Configure `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SITE_URL`,
   `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `RESEND_WEBHOOK_SECRET`, and
   `CRON_SECRET` in the target deployment. `SITE_URL` is the public HTTPS origin.
   Leave `PAYPAL_PAYMENT_URL` empty until the organizer supplies the real link.
   See [Resend setup](resend-setup.md) for sender verification and webhook setup.
4. Configure an external scheduler to call `GET /api/cron/auction` every minute
   with `Authorization: Bearer CRON_SECRET`. The endpoint finalizes due auctions
   and processes up to 20 notifications per invocation. This is required for
   unattended winner emails and retries. Vercel Hobby has no suitable built-in
   minute schedule; `vercel.json` remains empty. A database-only finalization job
   creates winner events but does not deliver them.
5. Subscribe the Resend webhook at `/api/webhooks/resend` to delivered, delayed,
   bounced, complained, failed, and suppressed events. Live emails carry the
   `auction_notification` tag. Delivery updates are saved to
   `auction_notification_jobs`; older `auction_job` tags still use their old queue.

After a successful item-page bid, the browser calls the authenticated
`POST /api/notifications/process` endpoint. Next.js runs delivery after the
response. Notification failures leave the accepted bid intact, and the scheduler
picks up durable jobs later. This browser nudge supplements the scheduler.
The older organizer dashboard's processing button operates on its original
`auction_items` flow; use the authenticated cron endpoint for the live catalog.

## Verification and operations

In an isolated deployment with two test bidders, have one take the lead and the
other overtake their maximum. Confirm the previous leader receives one outbid
email with the item URL and public price. Raising the same leader's maximum
should send none. Close the auction and confirm exactly one winner email with
the final price, which can be lower than the private maximum. An unsold item
should create no winner email. Confirm the PayPal placeholder, then test a real
configured PayPal link in the isolated deployment when one is available.

Jobs snapshot the recipient, title, and public price when the event is created.
Resend sends use the event key for deduplication. Queue claims have exclusive
leases; provider failures retry with backoff up to six attempts. Sends stop for
review before Resend's 24-hour idempotency window expires. Closed or archived
outbid notices are cancelled. Winner notices retain their original auction and
amount across resets. Inspect `auction_notification_jobs` with a trusted server
or SQL session for `failed` / `review` statuses and delivery failures; the older
dashboard does not list this queue. Check provider delivery before resetting a
reviewed job; do not blindly replay events after the deduplication window.

Local automated checks: `npm run test:server`, `npm run lint`, and
`npx tsc --noEmit`. Tests use an in-memory database and mocked Resend requests;
they do not send real emails or modify shared Supabase.
