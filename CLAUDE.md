@AGENTS.md

# Creed: what a change must respect

`README.md` says what the app is, how to start it and how it goes online. This file holds the rules and the lessons, so that a new
session can carry on without finding them again.

## Starting in a fresh container

```bash
pnpm install && pnpm db:start && bash scripts/make-env-local.sh && pnpm demo
```

`pnpm db:start` starts Docker by itself when it can. After `pnpm db:reset` delete `.next/cache/fetch-cache` (`pnpm dev`: every
`fetch-cache` under `.next`) and start the server again, or the pages keep showing things that are gone.

| Check                                                           | Time    | When                         |
| --------------------------------------------------------------- | ------- | ---------------------------- |
| `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test` | 1 min   | before every commit          |
| `pnpm test:db`                                                  | 2 min   | after a change in `supabase` |
| `pnpm test:e2e --trace off` (all) or `... -g "words"` (some)    | 4 min   | before every push            |
| `pnpm check:secrets --history`                                  | seconds | before every push            |

`pnpm install` also switches on a hook that looks for secrets in what you are about to commit. If it finds one, take the secret out; never
go around the hook. New versions of packages are only taken when they are a week old (`pnpm-workspace.yaml`), because stolen packages are
usually found within days.

Work on a branch, open a draft pull request, and wait for both jobs on GitHub (`checks` and `db-and-browser`).

## Never

- No keys, no `.env.local`, no `.demo-login.json`, no real people's data in the repository. It may be public.
- No code that always works, no hidden door, no switch that turns off a check "for testing".
- Never edit a migration that a real database already has. Add a new file. The online database has all of them since 24 December 2026;
  `node scripts/online-db.mjs check` says which file it does not have yet.
- Never let more people see phone numbers, addresses, bank accounts or a rider's place than today. Phone and bank numbers are
  encrypted (`src/server/security/field-crypto.ts`); a rider's trail is deleted after 24 hours. `tests/db/strangers.test.ts` holds the list
  of who sees what; it only gets longer when the owner says so.
- Never describe an open hole in a commit, a pull request or a comment. Close it first.
- Never make a test pass by skipping it, by a longer wait, or with `{ force: true }`.

## Money

- Whole kobo everywhere, `bigint` in the database. `formatNaira` for the screen.
- The customer pays the order plus Paystack's charge (`src/lib/pay-charge.ts`). A refund gives back the order's money, not the charge.
- Commission is a share of the items after the shop's own discount, never of the delivery, and is fixed when the order is placed.
- Creed's delivery price comes from the distance between two areas (`delivery_*` settings). Riders keep `rider_share_bps` of it, also
  when an offer made it cheaper for the customer. For now Creed has no riders of its own: every shop delivers itself and sets its fee,
  and at payment the fee goes to the shop's chosen rider (`split_rider_shares`). Creed's own riders stay in the database, unused.
- Every refund carries our own number at Paystack (`createRefund({ id })`), which takes a number once. Never leave it out: that is what
  makes a second try safe after a lost answer.
- A refund that did not go must reach a person: `refund_outcome_core` puts it on the administrators' list and `recordOutcome` sends
  the e-mail.

## Database

- The rules live in SQL functions and policies, not only in the app. The app calls functions; it does not write tables.
- New function: `security definer set search_path to ''`, full names (`public.orders`), and its own `grant execute`. New functions are
  closed until then. Errors: `raise exception 'short_code' using errcode = '22023'`, with the sentence for people in
  `src/lib/db-errors.ts`.
- New table: `enable row level security`, policies for each role, and the restrictive one with `app_private.mfa_satisfied()`.
- In policies write `(select app_private.has_any_role(...))` and `vendor_id in (select app_private.my_shop_ids())`. Without the
  `select` the function runs once for every row. `tests/db/busy-town.test.ts` guards this.
- Lists for staff and shops are searched, counted and cut into pages in the database. Sums come from one query over the whole set
  (`shop_balances()`, `rider_balances()`), never from one call for each row. Creed was tried with 800 shops, 32,000 items and 150,000
  orders: every page stayed under a second. Keep it so.
- `platform_settings` refuses unknown keys and values out of range (`app_private.setting_rule`). A new setting needs a line there and in
  `src/server/modules/engagement/settings-catalog.ts`.
- PL/pgSQL is not checked when it is created. Call every new function once in a test.
- Every `update` and `delete` has a `where`, also on a table with one row. Through the API Postgres refuses the others (`safeupdate`), though
  they work by hand and in a database test.
- A function that every page calls is written in PL/pgSQL, not in SQL: a SQL function with `set search_path` is planned again at every call.
  One that looks up a single id also gets `set plan_cache_mode to force_generic_plan`.
- `orders.assigned_rider_id` is only the rider a shop picked out of its own. Who carries an order is `app_private.rider_of(p_order)`.
- Every question from outside passes `creed_door.check_request()` first: Creed's own key (`SUPABASE_DOOR_KEY`), a session that is still open,
  an account that is not locked. So signing out and locking work at once.
- Money, roles, settings and opening a locked account ask for an authenticator code of the last 30 minutes
  (`app_private.require_fresh_code()`; the app shows "Is it still you?"). The team's sign-in ends after 12 hours. A test that plays the team
  needs the time of the code in its claims (`AAL2(id)`, `claimsOf(who, minutes)`).

## Server

- Every action starts with `gate(...)`, and every page with a policy in `ROUTE_POLICIES`. Tests list both; a new one must be added.
- Actions return `done(...)`, `failed(text, field)` or `dbFailed(error, fallback, { code: 'field' })`, so the right box is marked.
- Reads go through `answer(reply, 'what')`: "not allowed" and "not there" are `null`, a database that did not answer is an error page
  with "Try again". Never show an empty list for a failure.
- What visitors see is kept with `kept(...)` (`src/server/kept.ts`), so a thousand people who ask the same thing cost one question. After a
  change call `shopChanged(shop, item)` or `forget(tag)`, never `updateTag` alone: each server also remembers its last answers.
- The frame of a page asks one question about the person: `loadMe()`. Do not add another one to a shell or a layout.
- An open page asks `/api/pulse` every few seconds and is read again only when its stamp changed (`AutoRefresh`). What should show by itself
  belongs into the stamp (`public.pulse`), not into a shorter timer.
- The master key (`createSupabaseServiceClient`) goes past every rule of the database. Before it is used, the action has read the thing with
  the person's own rights.
- Anything that costs money or can be guessed (sign in, codes, payments, messages) has a `rateLimit` on the account, the e-mail or the
  code. A limit on an internet address is a `crowdLimit` with room for hundreds: MTN and Airtel put thousands of phones behind one.

## Screens

- Colours, type and shapes are tokens in `src/app/globals.css`: zobo `#B5124E`, deep zobo `#6E0B33`, cucumber `#CDF58F`, leaf
  `#1D7A3A`, petal `#FBF4F7`, ink `#2A0F1C`; Unbounded for headings and prices, Archivo for text. The torn receipt edge and the
  signature are Creed's marks. Use them where a thing is paid or signed, not as decoration.
- Classes only. The page's security rules block inline styles.
- `cn()` only joins. When you hand a shared part a class that fights one of its own (`px-3` on a `Button`, `mb-0` on `Figures`), write it with
  `!` (`px-3!`), or the order in the finished stylesheet decides who wins. Boxes to type in (`control`) stand below the utilities and need none.
- Phones first (390 px wide). A list in a `grid` starts with `grid-cols-1`, or long names push the page wider than the phone.
- Links and search forms come from `@/components/ui/link` (`Link`, `Form`), never from `next/link` or `next/form`: those ask the server for a
  preview of every page on the screen, some twenty questions for one page view. ESLint refuses them.
- No `<Suspense>` around a part of a page. It wakes up after the rest, and a tap in between makes React redraw it with an error. Every
  page is made for each request, so nothing needs one.
- On a cheap phone the page is seen a second or two before its buttons work. `FirstMoment` in the root layout notes a tap in that time and does
  it once the page is awake.
- Nothing moves or scrolls by itself when a page wakes up, because a finger may be on it. What only the phone knows (is Creed installed, are
  alerts on) is decided in `FirstMoment`, before anything is drawn. A part that scrolls itself into view asks `useCameLater()` first.
- What reads a page again by itself (`AutoRefresh`, the live map) asks `formWaits()` first, or it gets in the way of Paystack opening.
- Forms use `useForm` or `ActionForm`. They keep what was typed, move to the first wrong box and say aloud what happened.
- Words: short, plain, active, sentence case. A button says what it does and the message after it uses the same word. No labels in
  capitals, no arrows on links, no emoji. "Shop", not "vendor".
- One hue for a chart with one series, a table for those who cannot see it, no number on every bar.
- An empty page says what to do next. An error says what went wrong and how to fix it.

## Tests

- `tests/e2e/kit.ts` makes people, shops, riders and orders. `open(person, { desk, at, camera })` gives that person a browser of their
  own. Stories run side by side on an empty database, so they never lean on data that is there already.
- Every new thing that people can do gets a story; every rule in the database gets a test that tries to break it.
- `tests/db/strangers.test.ts` calls **every** open function as seven kinds of strangers, with other people's ids, and reads every table. A new
  function whose boxes it cannot fill by itself needs a line in `calls` (`tests/db/burglar-town.ts`); a new private thing needs a word in
  `SECRETS`.
- No story pulls one of the owner's brakes (accounts, payouts, refunds): they count for the whole database, and the other stories run beside it.
- Database tests may set their own prices and settings: `tests/db/settings-come-back.ts` puts the real ones back at the end.
- `open(person, { strange: true })` gives a phone nobody knows, so the code by email is asked for. Without it the phone is known.
- `scripts/fake-paystack.mjs` stands in for Paystack. Amounts choose what it does with a refund: ending in 666 it says no the first
  time, in 777 it waits for an account number, in 888 it never answers. Account numbers ending in 0000 do not exist.

## How some things work

- **Online.** `scripts/online-db.mjs` sets up the database, brings new migrations to it and checks it; `scripts/check-online.mjs` knocks on the
  finished app from outside. The port of the real database is shut for everybody, so `psql`, `supabase db push` and `db dump` do not reach it.
- **Accounts.** Three doors: `/signup`, `/apply` (shop) and `/rider-apply`. All ask for the birthday and confirm the e-mail with a code or
  the link. Shop and rider accounts do not shop. Creed's team needs an authenticator app.
- **Places.** An area is a part of town; a spot is a known place in it (a gate, a hostel, a market). Both can be pasted as a list under
  Places. An address at a spot needs no street. A tap on "use my location" fills in the area and the street (`name-place.ts`).
- **Orders.** Paid orders wait at most `vendor_response_hours` of opening time for the shop. Unpaid ones end after
  `unpaid_order_expiry_minutes`. Only `app_private.step_order` changes a status.
- **Paying.** An order up to `pay_on_delivery_max_kobo` is placed without money (`pay_on_delivery_enabled`). On a delivery the fee can be
  paid once the parcel has left the shop and the trip does not start without it (nor is the address told: `fee_owed`), the goods at the door; `app_private.due_now` says what, `order_paid` whether all of it is in. Never
  test "a payment succeeded" where you mean "the order is paid".
- **Part first.** A shop with a physical address (`shop_premises`) may take 10 to 100% of the things before delivery, after the team has
  been there and an administrator allows it; a new address has to be seen again. The customer chooses at checkout. Such an order is
  `on_delivery` with `upfront_kobo`, stays `PENDING_PAYMENT` until that part is in, and the delivery fee is counted apart from it
  (`app_private.fee_in`). Pay on delivery stays open at those shops too,
  unless an administrator makes a shop payment first only (`upfront_only`).
- **Handover.** Shop, rider and customer sign, and the signature must look like the saved one. Or one scans the other's code.
- **Riders of a shop.** A code from the shop joins them, and that is the only way to sign up as a rider now. A shop without a rider
  delivers itself (`vendor_deliver_myself`) and hands over with the same signature or code.
- **Offers.** Of a deal, a price for more pieces and the normal price, the lowest counts. A raised price ends the deal and blocks a new one
  for seven days. At least ₦150 of every order is always paid.
- **Off until the owner turns them on** (Settings): rewards for inviting friends, sponsored items, reminders about a full cart, money as a
  birthday present, splitting payments at Paystack.
- **Timers** run inside the database (`…_timers.sql`). They call the app only when something waits to be sent.

- **Doors.** A shop, a rider or an account under attack needs a code by email on a phone that is new (`known_devices`, cookie
  `__Host-creed-device`); the team shows its authenticator. Wrong passwords count for the account, the phone and the internet address, and a
  phone that has signed in before is let in even while strangers are guessing. The answers never say whether an account exists.
  `door_*` functions in `…_doors.sql`, `src/server/modules/identity-and-access/doors.ts`.
- **Accounts are opened by the server only.** Sign-up is off at Supabase (`enable_signup = false`). Every code and link is made by us; the
  password is changed before a new link is made, because that closes the old ones.
- **The guard** (`…_guard.sql`, `…_watch.sql`, page Guard) notes signals, weighs them, blocks an address for strangers, holds money back, locks
  an account and tells the owner. A new rule is a function `guard_rule_<name>` with a line in `guard_watch()`. Say something through
  `app_private.guard_report(kind, level, subject, title, story, did, link)`: `story` is what happened and what the owner should do, `did` only
  what Creed itself has done.
- **Bank accounts.** A changed one waits `bank_change_wait_hours` before anything is paid into it, and the owner of the account is told by
  email. Only the owner of a shop sees or changes it, with the password.
- **Texts other people read** hold no phone number, link, handle or bank account, and nobody calls itself Creed (`…_words.sql` and
  `src/lib/contact-in-text.ts` say the same; a new text column gets the trigger `no_contacts`).
- **Photos** lie in the database and have one address each, with a version in it. Any other address is a 404 without a question
  (`src/server/modules/shop/photo-address.ts`).
- **Messages.** `app_private.notify` writes one, `notify_crowd` the same news for thousands of people. The sender takes only what is `waiting`, by
  `turn`: safety first, then orders and money, news about prices last. It starts right after an action (`kickDispatch`), or by the timer.
- **Signatures** are compared by the app and counted by the database (`signature_try`): twelve tries for one order and day.
- **The record of changes** shows every `audit_events.action` in words: a new one needs a line in `ACTIONS` (`src/lib/staff-words.ts`).

## Known and left for later

- Ten categories have no picture of their own yet and show an icon.
- The legal texts are drafts with open places in square brackets.
- Riders are approved without a check of their identity document.
