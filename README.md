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
Supabase's free plan allows two running projects for each person, pauses a project after a quiet week and makes **no backups**. Pro makes
one every day and keeps the last seven. Free is fine for trying things out; for real orders use Pro.

1. **Supabase.** Make a project (Postgres 17) and load the database: `pnpm exec supabase link`, then `pnpm exec supabase db push`.
   Then, in the dashboard under Authentication:
   - URL Configuration: the address of the app as Site URL.
   - Sign In / Providers: **Allow new users to sign up: off.** Creed's server opens the accounts itself; nobody else should be able to.
   - Sign In / Providers, Email: on, confirm email on, secure password change on, password at least 8 characters with letters and digits,
     code length 6.
   - Emails, SMTP Settings: your Brevo SMTP details. Without them Supabase sends only a few emails an hour.
   - Emails, Templates, Confirm signup: subject `Your Creed code: {{ .Token }}`, text from `supabase/templates/confirmation.html`.
   - Multi-Factor: authenticator app on. Creed's team cannot get in without it.
   - Rate Limits: Supabase counts by address, and for everybody it sees the address of your server. With its own numbers, people would be
     signed out on a busy day. Set sign-ins and token refreshes to 10,000 in five minutes, sign-ups and token verifications to 1,000, and
     emails to what your Brevo plan allows. Creed counts wrong passwords and codes for each account itself.
2. **Vercel.** Import this repository and set the variables from `.env.example`. `APP_ENV` must be `production`. Mark every key and secret
   as Sensitive, so that Vercel shows it to nobody again.
3. **The door key.** The database answers only a server that sends `SUPABASE_DOOR_KEY`, so a stolen Supabase key alone opens nothing.
   Make one with `openssl rand -hex 32`, set it on Vercel, deploy, and then store its fingerprint once in the Supabase SQL editor
   (`printf %s 'the key' | sha256sum` prints it):

   ```sql
   insert into app_private.door_keys (hash) values ('the fingerprint, 64 characters');
   ```

4. **Paystack.** Settings, API Keys & Webhooks: `https://your-address/api/webhooks/paystack` as the webhook address. Creed should have a
   business of its own at Paystack. Two apps on one business share one balance and get each other's messages.
   When a customer's bank asks for money back (a dispute), Paystack wants an answer **within 16 hours** or it gives the money back from
   your balance. Creed tells you at once; the answer is given at Paystack.
5. **Timers.** Unpaid orders, unanswered orders, birthdays and old locations are handled inside the database. To let it also send
   waiting emails and give money back within two minutes, run this once in the Supabase SQL editor:

   ```sql
   select vault.create_secret('https://your-address', 'creed_app_url');
   select vault.create_secret('the value of JOBS_SECRET', 'creed_jobs_secret');
   ```

   Without this the daily call from Vercel does it (`vercel.json`). It only works when `CRON_SECRET` is set.

6. **You as the first administrator.** Sign up in the app, then run this once in the SQL editor. The app asks you to connect an
   authenticator app at the next sign-in. After that you give roles to others under Roles.

   ```sql
   insert into public.role_assignments (user_id, role)
   select id, 'platform_admin' from auth.users where email = 'you@example.com';
   ```

7. **Before the first order:** look at Settings, Areas of Kaduna and Pickup spots in the admin area, approve at least one rider, and have a lawyer check the
   texts in `docs/legal`. They are drafts until their `Status:` line says `final`.

## The guard

Creed watches itself. The guard lives in the database, works by fixed rules, and shows everything it does under **Guard** in the admin area.

- **It stops** guessed passwords and codes, floods of false accounts, false payment messages, payouts to a bank account that was changed
  in the last two days, and money of a shop or rider that somebody has good reason to doubt.
- **It asks for more** when a shop, a rider or a troubled account signs in on a phone nobody knows (a code by email), and before the team
  touches money, roles or settings (a fresh authenticator code).
- **It tells you** by email and in the app about customers and shops who may be one person, parcels that never arrive, a new person on the
  team, a sign-in of the team on a new phone, stolen cards, and a rule of the database that is not the one that was installed.
- **It checks the house** every night: twelve questions such as "does the money add up" and "is a private table open".
- **You have three brakes:** new accounts, payouts, refunds.

An app that nobody can break into does not exist. Against a flood of visits by machines, switch on Attack Challenge Mode under Firewall at
Vercel.

## When something goes wrong

**Somebody got in, or you think so.** Guard, Emergency brakes: stop payouts and refunds first. Lock the account under Users. Then change
the keys below that the person may have seen.

**A key got out.** Make a new one, set it on Vercel and deploy again. Then:

| Key                         | Also                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_SERVICE_ROLE_KEY` | Delete the old one in Supabase after the deployment                                                                       |
| `SUPABASE_DOOR_KEY`         | Add the new fingerprint to `app_private.door_keys` **before** the deployment, delete the old row after it                 |
| `PAYSTACK_SECRET_KEY`       | Paystack makes the new one; the old one dies                                                                              |
| `JOBS_SECRET`               | `select vault.update_secret((select id from vault.secrets where name = 'creed_jobs_secret'), 'the new value');`           |
| `BANK_DATA_KEYS`            | Keep the old key beside the new one until `scripts/rotate-keys.mjs` has moved everything                                  |
| `PICKUP_CODE_SECRET`        | Codes of open orders change, and phone numbers that already have an account are not recognised any more. Only if you must |

**You cannot get in yourself.** The Supabase SQL editor is the spare key. Whoever has your Supabase password has everything, so that
account needs a second step too.

```sql
-- the phone with the authenticator app is gone: the next sign-in connects a new one
delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'you@example.com');
-- your account is locked
delete from app_private.account_locks where user_id = (select id from auth.users where email = 'you@example.com');
```

**Something important was deleted or changed.** Supabase, Database, Backups: put back the copy of the day before (Pro only). Orders since
then are lost in the app but not at Paystack: compare them under Payments and refunds. For copies of every minute there is Point-in-Time
Recovery, about $100 a month. On the free plan make a copy yourself: `pnpm exec supabase db dump --linked --data-only -f copy.sql`. It
holds everybody's data, so keep it locked away and never in the repository. `scripts/db-restore-drill.sh` tries a copy and a restore on
your own computer.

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
- `pnpm check:secrets` looks for keys that must not be in the repository. It also runs by itself before every commit.

## Checks

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test   # quick
pnpm test:db                                                    # needs the local database
pnpm test:e2e                                                   # the whole app in a browser
```
