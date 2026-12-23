# Creed

The marketplace for Kaduna. Shops sell, riders deliver, and the customer signs when the order arrives.

One app, four places:

| Who          | Where     | What they do there                                                                                                               |
| ------------ | --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Customer     | `/`       | Search, fill a cart from several shops, see the whole price, pay with Paystack or at the door, follow the rider on the map, sign |
| Shop         | `/vendor` | Items, deals, promo codes, orders, own riders, earnings                                                                          |
| Rider        | `/rider`  | Trips with distance and pay before they accept, handover by signature or code, pay                                               |
| Creed's team | `/admin`  | Shops and riders to approve, orders, reports, money, places, prices, growth                                                      |

## Start it on your own computer

You need Node 22, pnpm and Docker.

```bash
pnpm install
pnpm db:start                    # the database, in Docker
bash scripts/make-env-local.sh   # writes .env.local with local keys
pnpm dev                         # http://127.0.0.1:3000
```

In other terminals, when you need them:

```bash
pnpm demo          # sample shops, items and orders; the password is written to .demo-login.json
pnpm dev:paystack  # a pretend Paystack, so you can pay without money
pnpm jobs:once     # does now what the timers do online
pnpm db:reset      # empties the database and builds it again from supabase/migrations
```

Emails are not sent from your computer. They are kept at `http://127.0.0.1:54326/messages`.

## Put it online

The plans that fit, as of December 2026: Vercel's free plan is for personal, non-commercial use only, so a shop that sells needs Pro.
Supabase's free plan allows two running projects for each person, pauses a project after a quiet week and makes no daily backups. It is
fine for trying things out; for real orders use Pro.

1. **Supabase.** Make a project (Postgres 17) and load the database: `pnpm exec supabase link`, then `pnpm exec supabase db push`.
   Then, in the dashboard under Authentication:
   - URL Configuration: the address of the app as Site URL.
   - Sign In / Providers, Email: confirm email on, password at least 8 characters with letters and digits, code length 6.
   - Emails, SMTP Settings: your Brevo SMTP details. Without them Supabase sends only a few emails an hour.
   - Emails, Templates, Confirm signup: subject `Your Creed code: {{ .Token }}`, text from `supabase/templates/confirmation.html`.
   - Multi-Factor: authenticator app on. Creed's team cannot get in without it.
   - Rate Limits: Supabase counts by address, and for everybody it sees the address of your server. With its own numbers, people would be
     signed out on a busy day. Set sign-ins and token refreshes to 10,000 in five minutes, sign-ups and token verifications to 1,000, and
     emails to what your Brevo plan allows. Creed counts wrong passwords and codes for each account itself.
2. **Vercel.** Import this repository and set the variables from `.env.example`. `APP_ENV` must be `production`.
3. **Paystack.** Settings, API Keys & Webhooks: `https://your-address/api/webhooks/paystack` as the webhook address.
4. **Timers.** Unpaid orders, unanswered orders, birthdays and old locations are handled inside the database. To let it also send
   waiting emails and give money back within two minutes, run this once in the Supabase SQL editor:

   ```sql
   select vault.create_secret('https://your-address', 'creed_app_url');
   select vault.create_secret('the value of JOBS_SECRET', 'creed_jobs_secret');
   ```

   Without this the daily call from Vercel does it (`vercel.json`).

5. **You as the first administrator.** Sign up in the app, then run this once in the SQL editor. The app asks you to connect an
   authenticator app at the next sign-in. After that you give roles to others under Team.

   ```sql
   insert into public.role_assignments (user_id, role)
   select id, 'platform_admin' from auth.users where email = 'you@example.com';
   ```

6. **Before the first order:** look at Settings and Places in the admin area, approve at least one rider, and have a lawyer check the
   texts in `docs/legal`. They are drafts until their `Status:` line says `final`.

## Where things are

```
src/app              pages and routes (Next.js App Router)
src/components       what the pages are made of
src/server/modules   one folder for each part of the work: orders, payments, riders, support ...
src/lib              small helpers that know nothing about the server
supabase/migrations  the database. The rules about money, orders and who may see what live here, not only in the app
docs/legal           terms, privacy and agreements. After a change: node scripts/sync-public-legal.mjs
scripts              local tools
tests                database tests and browser tests (unit tests stand next to the code)
```

Good to know before you change something:

- Money is always whole kobo.
- Every table is closed by default (row level security) and every database function must be opened on purpose with `grant execute`.
- Settings that the owner may change (commission, delivery price, opening for orders ...) are in the admin area, not in the code.
- `pnpm check:secrets` looks for keys that must not be in the repository.

## Checks

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test   # quick
pnpm test:db                                                    # needs the local database
pnpm test:e2e                                                   # the whole app in a browser
```
