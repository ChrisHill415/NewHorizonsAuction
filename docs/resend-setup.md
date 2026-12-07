# One-time website setup

This is the technical setup guide. After completing it, hand the organizer
[the operating guide](auction-operator-guide.md) and their own organizer login.

For the live catalog's proxy-bidding notifications, start with
[live auction email setup](auction-notifications.md). The database and organizer
instructions below describe the older, separate `auction_items` workflow.

## What is implemented

- Supabase registration, login, email confirmation, password recovery, and password update.
- Current main catalog preserved, separate live item permalinks, verified-bidder bidding, and organizer controls.
- Atomic bid acceptance and outbid email jobs. Raising your own bid sends no outbid email.
- Scheduled auction closing, one winner/order per item, winner emails, and My bids with links to winning orders.
- Resend queue processing, retries, duplicate protection, and signed delivery webhooks.
- Organizer views for bids, orders, email failures, manual retries, and reminders.
- Optional per-order payment instructions/HTTPS link and manual payment confirmation.

**Payment processing is deferred.** No card charging, checkout provider, automatic
payment confirmation, shipping calculation, tax calculation, refund, or dispute
automation is included. Add a payment provider later at the order layer. Never
mark an order paid based solely on a browser redirect; verify the provider's
signed webhook and the order/amount/currency when adding that integration.

## Integration boundary with current main

The existing catalog and `/admin/items` APIs are preserved. Live proxy-bid and
winner events now use `auction_notification_jobs` and the authenticated cron
endpoint, as described in [live auction email setup](auction-notifications.md).
The older organizer workflow uses separate `auction_*` tables and
`/api/admin/auction-items`. My bids currently shows only that separate ledger.
Existing `approved_admins` permissions
continue to control the original item-management screens, while `auction_admins`
controls the separate notification dashboard. Do not enable both auction paths
for the same public event until these ledgers and closing workflows are unified.

## 1. Organization-owned accounts

The organization should own its domain/DNS, hosting project, Supabase project,
and Resend account, with billing and recovery details maintained by the owner.
Keep development and production on separate Supabase/Resend environments.
Preview deployments must not share production database or email credentials:
their organizer processing button can close real auctions and send real emails.

## 2. Database and the first organizer

Back up and review the target database first. Run
`supabase/migrations/202611290001_auction_email.sql` once in the Supabase SQL
Editor, or apply it through the project's Supabase CLI migration workflow. It
creates dedicated `auction_*` tables and functions only; it does not write to
previously existing tables. Photo upload storage is optional: run
`supabase/optional/auction-photos.sql` separately when you want to add the
`auction-photos` bucket. Until then, use image URLs or leave photos blank. Do not rerun an applied migration.

No sample items are published. Register and confirm the organizer's account
through the website, then grant that account access in SQL Editor:

```sql
insert into public.auction_admins(user_id)
select id from auth.users where lower(email) = lower('organizer@example.org')
on conflict do nothing;
```

Replace the example email. Confirm the account appears in `auction_admins`.
Additional organizers can be granted access the same way. To revoke access,
remove their row. Browser profile metadata never grants organizer privileges.
All auction tables have RLS enabled and no browser-access policies. API routes
validate the user's access token with Supabase; only the private server key can
invoke the transaction functions. Do not add public write policies.

## 3. Verify the sending domain in Resend

Add a domain/subdomain owned by the organization in Resend. Add the DNS records
Resend supplies (SPF/DKIM) and wait until the domain is verified. Configure DMARC
for the sending domain with your DNS administrator. Choose a sender such as
`New Horizons Auction <auction@updates.example.org>` and a monitored reply address.

Create a sending API key restricted to the sending domain where available.
Store it in the hosting provider's secret settings and `.env.local` for local
development; never commit it or prefix it with `NEXT_PUBLIC_`.

References: [verified domains](https://resend.com/docs/dashboard/domains/introduction),
[Supabase SMTP integration](https://resend.com/docs/send-with-supabase-smtp).

## 4. Configure Supabase Auth to deliver through Resend

Enable the Email authentication provider. Keep email confirmation enabled:
bidding requires a verified email address.

In Supabase **Authentication → Email → SMTP Settings**, enable custom SMTP:

| Setting | Value |
| --- | --- |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | Resend sending API key |
| Sender | The verified sender address and organization name |

Supabase's default email service is for testing and restricts recipients. The
application's `RESEND_API_KEY` does **not** configure Supabase SMTP; both must
be configured. Supabase generates recovery tokens and sends auth emails through
SMTP; the app uses the Resend API for auction messages.

In **Authentication → URL Configuration**:

- Set Site URL to the production website origin.
- Allow the exact production `/login` and `/reset-password` URLs.
- In development, allow `http://localhost:3000/login` and
  `http://localhost:3000/reset-password` in the development project.
- Preserve `{{ .ConfirmationURL }}` in the recovery and confirmation templates.
- Disable link tracking on auth emails to avoid rewriting recovery links.
- Review Auth email rate limits and Resend quotas for the expected audience.

References: [Supabase SMTP](https://supabase.com/docs/guides/auth/auth-smtp),
[production checklist](https://supabase.com/docs/guides/deployment/going-into-prod).

## 5. Hosting environment

Copy `.env.example` into `.env.local` for local development. Configure these
values in the production hosting project, then redeploy:

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public browser key |
| `SUPABASE_SERVICE_ROLE_KEY` | Private backend secret/service-role key |
| `SITE_URL` | Canonical origin, e.g. `https://auction.example.org`, with no path |
| `RESEND_API_KEY` | Resend sending API key |
| `EMAIL_FROM` | Verified sender address, optionally with a display name |
| `EMAIL_REPLY_TO` | Monitored organization address |
| `RESEND_WEBHOOK_SECRET` | Signing secret created in the next step |
| `CRON_SECRET` | Random secret, at least 32 characters |

`SITE_URL` must use HTTPS in production. Email destinations use this configured
origin rather than trusting the request host. Only the first two variables are
public. Restart the development server after changing environment variables.

Use Node.js 24 LTS and install with `npm ci`. Build with `npm run build`.

## 6. Resend delivery tracking

Create a Resend webhook pointing to
`https://YOUR_DOMAIN/api/webhooks/resend`. Subscribe to:

- `email.delivered`
- `email.delivery_delayed`
- `email.bounced`
- `email.complained`
- `email.failed`
- `email.suppressed`

Save its signing secret as `RESEND_WEBHOOK_SECRET` and redeploy. The endpoint
verifies the raw request's signature before updating records. Auction messages
carry an `auction_job` tag; SMTP account emails are ignored by this queue's webhook.
Configure production webhooks only against production. Ensure deployment
protection allows signed webhook requests through to the endpoint.

## 7. Automatic closing and email processing

Automatic scheduling is **off by default** so the project can deploy on Vercel
Hobby. During testing, use **Process pending work now** in the organizer dashboard
to close due auctions and send queued messages. Without a scheduler, those jobs
do not run automatically when the browser is closed.

For unattended processing, configure an external managed scheduler to call
`GET https://YOUR_DOMAIN/api/cron/auction` every minute with
`Authorization: Bearer CRON_SECRET`. Keep the secret in that scheduler's secret
store. The endpoint refuses missing/incorrect secrets.

Vercel's built-in per-minute cron requires Pro or Enterprise. Hobby's daily
schedule is not suitable for auction notifications. If the owner later chooses
a supporting plan, opt in by adding this to the root `vercel.json` and setting
`CRON_SECRET` in the production environment:

```json
{
  "crons": [{ "path": "/api/cron/auction", "schedule": "* * * * *" }]
}
```

Vercel supplies the bearer authorization header for its cron requests. Its cron
runs only on production deployments, not on localhost. Do not purchase a hosting
upgrade without the owner's approval.

Reference: [Vercel cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing).

Each run closes up to 100 due items and attempts up to 20 emails. Larger bursts
drain across subsequent runs. The database rejects late bids immediately even
if closing/notifications are waiting on the scheduler. Scale the worker before
events whose sustained volume exceeds this throughput. Configure an external
uptime check for the scheduler: the dashboard reports stale processing, but it
cannot alert someone while nobody is looking at it.

The dashboard's **Process pending work now** button provides an organizer-only
manual recovery action. It does not replace the scheduler.

## 8. Rehearse before handoff

Use a staging database and real inboxes, then repeat a small rehearsal against
the production configuration before publishing real auction items:

1. Register and confirm two bidder accounts and the organizer account.
2. Request a password reset; follow the delivered link, set a new password,
   and verify a new sign-in works. Try a missing/expired reset link as well.
3. As organizer, add a photo under 4 MB and publish a low-value test item with
   a closing time a few minutes ahead.
4. Bid as the first bidder, then the second. Confirm the first receives exactly
   one outbid email, with a working item link. Raising your own bid sends none.
5. Close all browser tabs. Wait for closing and the scheduled worker.
6. Verify the winner receives the correct item and winning amount. Follow the
   order link while signed out; sign-in should return to that same order.
7. Confirm another bidder cannot see the winner's order or organizer data.
8. Verify the dashboard shows a recent processing time and actual email delivery.
9. Add payment instructions/link, send a reminder, and verify the order page
   updates. No payment is collected automatically. Only mark paid after receipt.
10. In staging, temporarily invalidate the Resend key, generate an email job,
    and confirm it retries after restoring the key. Check processing after
    a redeploy and confirm the owner can sign in independently.

Automated validation: `npm run lint`, `npm run build`, `npm run test:server`,
`npm run test:e2e`. Server tests run the SQL in embedded PostgreSQL (PGlite),
including RLS/permissions, transactional rollback, idempotency, and winner/queue
rules. API/provider calls and browser Auth requests are mocked. These tests
do not prove live DNS, SMTP, provider quotas, scheduler execution, or delivery,
and PGlite tests do not simulate multiple independent PostgreSQL sessions.

## Recovery details for the maintainer

Jobs retain immutable item/amount/recipient snapshots and a unique event key.
The worker claims one job with a five-minute lease and conditional lease-token
updates. Failed sends use exponential backoff and stop after six attempts.
Provider acceptance is separate from actual delivery. Resend idempotency keys
are retained for 24 hours; ambiguous work older than 23 hours becomes **review**
instead of automatically risking another send. Check Resend's delivery record
before closing the review or explicitly sending a new winner reminder.
Reference: [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys).

An organizer can retry failed sends within that window. New winner reminders
are explicit fresh events, limited to one per order per five minutes. Paid
winner jobs and outbid jobs whose item has closed are cancelled before sending.
In-flight messages may still complete. Bounced/complained recipients need human
follow-up and must not be blindly retried. Resend suppression settings remain
the delivery authority.

Keep Auth records needed by the bid/order ledger; foreign keys intentionally
prevent deleting bidders with auction history. Review data retention with the
organization. Uploaded but unused photos are not automatically garbage-collected.
Database backups and provider quotas/billing require normal owner maintenance.
