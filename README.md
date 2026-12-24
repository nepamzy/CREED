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

You need Node 24, pnpm and Docker.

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

For the time of the work you need a personal token of Supabase in your terminal, as `SUPABASE_ACCESS_TOKEN` (Account preferences, Access
Tokens). Give it a short life, never write it into a file, and delete it when Creed is online.

1. **Keys of our own.** Make them once and keep a copy in a safe place: `openssl rand -hex 32` for `SUPABASE_DOOR_KEY`, and
   `openssl rand -base64 32` for `JOBS_SECRET`, `CRON_SECRET`, `PICKUP_CODE_SECRET` and the key in `BANK_DATA_KEYS`.
2. **Supabase.** Make a project with Postgres 17 in **Ireland** (`eu-west-1`). Its 20 letters stand in its address. Each command says what
   it did and may run again at any time:

   ```bash
   node scripts/online-db.mjs settings <20 letters> https://your-address
   node scripts/online-db.mjs push     <20 letters>
   node scripts/online-db.mjs keys     <20 letters> https://your-address
   ```

   `settings` closes sign-up from outside (Creed's server opens the accounts itself), sets passwords, codes and limits, and shuts the
   database's own port for the whole world. `push` runs the files of `supabase/migrations` that are not there yet. `keys` stores the
   fingerprint of `SUPABASE_DOOR_KEY`: from then on the database answers only a server that sends this key, so a stolen Supabase key
   alone opens nothing. It also tells the timers inside the database where the app is, from `JOBS_SECRET`.

3. **Vercel.** Import this repository and set the variables from `.env.example`. `APP_ENV` must be `production`. Take the **publishable**
   and the **secret** key of Supabase, not the old `anon` and `service_role` ones. Mark every key and secret as Sensitive, so that Vercel
   shows it to nobody again. The app runs in Dublin (`dub1` in `vercel.json`), next door to the database, because a page asks it several times.
4. **Brevo** sends every email, also the code for a new account. Until `BREVO_API_KEY` and `MAIL_FROM` are set, Supabase sends the codes: a
   few an hour, and only to people of your own Supabase team. That is enough to try things out, not to open.
5. **Paystack.** Creed should have a business of its own at Paystack. Two apps on one business share one balance and get each other's messages.
   In the list of businesses (top left), Add a Business, Duplicate an existing business copies the papers of one that is approved already.
   Then under Developers, in live mode:
   - Webhooks: `https://your-address/api/webhooks/paystack`. Creed also works without it: it asks Paystack itself when a customer comes back, when they press “I have paid already”, and every two minutes. Only a customer's complaint at their bank (a dispute) is then not shown in Creed; Paystack sends it by e-mail.
   - API configuration, **webhook signing secret**: make one, it goes into `PAYSTACK_WEBHOOK_SECRET`.
   - API configuration, **restricted key**: Transactions write, Disputes & Refunds write, Banks read, Verification write, and nothing else. It
     goes into `PAYSTACK_SECRET_KEY`. Whoever steals it cannot transfer the balance to an account of their own, which the full key could do
     (that one works too). Subaccounts write is only needed for "Paystack pays the shops" in the settings; leave it out until then, because it
     also lets a thief change where a shop's part goes.

   If Paystack ever turns the key away, the guard tells the owner at once.
   When a customer's bank asks for money back (a dispute), Paystack wants an answer **within 16 hours** or it gives the money back from
   your balance. Creed tells you at once; the answer is given at Paystack.

6. **You as the first administrator.** Sign up in the app, then run this once in the Supabase SQL editor. The app asks you to connect an
   authenticator app at the next sign-in. After that you give roles to others under Roles.

   ```sql
   insert into public.role_assignments (user_id, role)
   select id, 'platform_admin' from auth.users where email = 'you@example.com';
   ```

7. **Knock on every door.** The first command looks from inside, the second from outside, like a stranger. Both change nothing and name
   what is not as it should be. Once the app runs, switch the old Supabase keys off (Project Settings, API Keys).

   ```bash
   node scripts/online-db.mjs check <20 letters> https://your-address
   node scripts/check-online.mjs https://your-address
   ```

8. **Before the first order:** look at Settings, Areas of Kaduna and Pickup spots in the admin area, approve at least one rider, and have a
   lawyer check the texts in `docs/legal`. They are drafts until their `Status:` line says `final`.

**A new version** goes to the database first (`online-db.mjs push`) and to Vercel second. A file runs as a whole or not at all.

## How many people it carries

Measured in December 2026 on one machine with four cores that ran everything, with 800 shops, 32,000 items, 12,000 customers and 150,000
orders in the database. Visitors, customers, shops and riders opened pages as fast as they were answered: 109 pages and 34 small questions a second,
half of the pages within a third of a second, and not one error. A page costs about 24 ms of a processor at the app and 6 ms at the
database.

| People                                                 | Pages a second | What the database needs                                    |
| ------------------------------------------------------ | -------------- | ---------------------------------------------------------- |
| 12,000 spread over a day                               | 10 to 20       | a tenth of a core: Pro with the machine that comes with it |
| 2,000 in the same minute                               | 80             | half a core: Pro with a Small or Medium machine            |
| 12,000 in the same minute, a new page every 25 seconds | 480            | three cores: Pro with an XL machine (four cores)           |

The app itself grows by itself at Vercel (Pro). The machine of the database is changed under Project Settings, Compute and Disk; it takes a
minute or two in which Creed does not answer, so do it at night and before a big day, not during it. An order sends about four emails, so the
plan at Brevo has to grow with the orders. Photos lie in the database: a gigabyte holds about 4,000.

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
| `SUPABASE_DOOR_KEY`         | `online-db.mjs keys` with the new one **before** the deployment, delete the old row of `app_private.door_keys` after it   |
| `PAYSTACK_SECRET_KEY`       | Make the new one, put it in, deploy, then delete the old one at Paystack                                                  |
| `JOBS_SECRET`               | `online-db.mjs keys` with the new one right after the deployment                                                          |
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
Recovery, about $100 a month. On the free plan make a copy yourself: let your own address in for a moment (Project Settings, Database, Network Restrictions), run `pnpm exec supabase db dump --linked --data-only -f copy.sql`, and shut the port again with `online-db.mjs settings`. The copy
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
