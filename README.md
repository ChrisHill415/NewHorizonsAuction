# Local Setup

### 1. Clone the repository

```bash
git clone https://github.com/ChrisHill415/NewHorizonsAuction.git
cd NewHorizonsAuction
```

### 2. Install dependencies

```bash
npm install
```

### 3. Create environment variables

Copy `.env.example` to `.env.local` in the root of the project and fill in the shared Supabase project's values:

```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key
```

Located in Supabase when you go to project and click connect in top left.

Use the publishable key, never a service-role or secret key. Without these values the site renders with account forms disabled. Restart the dev server after changing them.


### 4. Run the development server

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

### 5. Bidder accounts

- `/register`: required full name, optional phone number, and email/password registration with password confirmation, then return to the catalog. Name and phone are saved in Supabase Auth user metadata as `full_name` and `phone`; a blank phone is omitted. If email confirmation is required, the catalog shows an inbox reminder while the bidder remains signed out.
- `/login`: email/password sign-in, a Forgot password link, and confirmation-email resend. Successful sign-in, restored sessions on login/registration pages, and valid confirmation links open the catalog.
- `/forgot-password`: request a password reset email.
- `/reset-password`: choose and confirm a new password after following the recovery email link. Missing or expired links offer a way to request another link. Successful updates return to the catalog signed in.
- `/`: the original sample catalog, available to browse while signed out. Signed-in bidders can view their bid history at `/bids`. Only verified organizers see Manage auction in the header.

The account layout lives in `app/(auth)/layout.tsx`, so it wraps login, registration, and password recovery pages. Account form CSS is scoped to `.account-card` to preserve the catalog’s styling. The home catalog retains its original sample rows and layout. The auction item routes and email links use the separate live auction tables. Add live auction items at `/admin` after completing the database and Resend setup below.

In the shared Supabase project, enable the Email authentication provider. Keep the project's email-confirmation policy; both confirmation-required and immediate-session registration are supported. Under Authentication → URL Configuration, add `http://localhost:3000/login` and `http://localhost:3000/reset-password` to the allowed redirect URLs for local confirmation and recovery emails. Add the corresponding URLs on your production domain before deployment. Keep the recovery email template linked to Supabase's `{{ .ConfirmationURL }}` so the reset link verifies the recovery token before returning to the app. Use the same host consistently (localhost and 127.0.0.1 have separate sessions). If configuring a separate local Supabase instance, use its URL and publishable key instead.

The existing client in `supabase.ts` is shared by the account screens and future data requests. `useBidderAuth()` exposes `{ user, loading, sessionError, notice, setNotice, loggingOut, logout }` in client components beneath the root provider. Wait until `loading` is false before using `user`; `user === null` means signed out. The SDK restores browser sessions, refreshes tokens, and synchronizes auth events across tabs. Logout uses `scope: "local"` to end this browser's session while leaving other devices signed in.

The account UI is client-side and does not establish a server cookie session. Auction API requests include the access token; the server verifies it with Supabase and enforces bidder ownership or checks the private `auction_admins` table. Auction tables deny direct browser access through RLS/privileges. The backend key is used only in modules protected by `server-only`.

### 6. Local verification

```bash
npm run lint
npm run build
npm run test:server
npx playwright install chromium
npm run test:e2e
```

Browser tests start an isolated dev server on `127.0.0.1:3100` with fictitious Supabase settings and intercepted Auth HTTP responses. They cover registration metadata with and without phone, required name and matching passwords, recovery email requests and retry, recovery sessions across reloads, password updates and retry, missing/expired links, sign-in redirects, and mobile layout. They do not create real accounts or prove that the shared Supabase project is configured correctly.

### 7. Resend and auction handoff

Complete [the one-time setup guide](docs/resend-setup.md) before enabling real bidding.
It covers the database migration, organizer access, domain verification, Supabase
SMTP, private environment variables, delivery webhook, production scheduler, and
real-inbox rehearsal. Without the server settings/migration, auction API calls
return a service-unavailable message; no sample bids or pretend email successes
are shown.

Routine operation lives at `/admin`: add/edit draft items and upload photos,
follow bids, review winners, enter payment instructions, retry failed emails,
and explicitly send payment reminders. Payment processing is deferred; payment
status is recorded manually by an organizer after receipt. Hand over
[the organizer guide](docs/auction-operator-guide.md) when setup and rehearsal pass.

`vercel.json` configures per-minute processing, which requires a Vercel plan that
supports that interval, or an external scheduler configured as described in the
setup guide. It runs independently of open browser tabs. Larger notification
bursts drain across runs (up to 20 emails per invocation).

Server tests use embedded PostgreSQL for the actual migration/functions and mock
external services. Auction browser tests mock Auth and application APIs. They
verify the interface, access errors, sign-in return links, bid submission, admin
workflows, and mobile layout. Live delivery/scheduling still require the rehearsal.

### 8. Before starting new work

Keep current feature work on its branch. For a new task, after saving or committing existing changes, update your local `main` branch:

```bash
git checkout main
git pull origin main
```

Then create a new branch:

```bash
git checkout -b feature/your-feature-name
```
