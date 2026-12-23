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
| `pnpm test:db`                                                  | 1 min   | after a change in `supabase` |
| `pnpm test:e2e --trace off` (all) or `... -g "words"` (some)    | 4 min   | before every push            |
| `pnpm check:secrets`                                            | seconds | before every push            |

Work on a branch, open a draft pull request, and wait for both jobs on GitHub (`checks` and `db-and-browser`).

## Never

- No keys, no `.env.local`, no `.demo-login.json`, no real people's data in the repository. It may be public.
- No code that always works, no hidden door, no switch that turns off a check "for testing".
- Never edit a migration that a real database already has. Add a new file. (Files that never ran online may still be edited.)
- Never let more people see phone numbers, addresses, bank accounts or a rider's place than today. Phone and bank numbers are
  encrypted (`src/server/security/field-crypto.ts`); a rider's trail is deleted after 24 hours.
- Never make a test pass by skipping it, by a longer wait, or with `{ force: true }`.

## Money

- Whole kobo everywhere, `bigint` in the database. `formatNaira` for the screen.
- The customer pays the order plus Paystack's charge (`src/lib/pay-charge.ts`). A refund gives back the order's money, not the charge.
- Commission is a share of the items after the shop's own discount, never of the delivery, and is fixed when the order is placed.
- Creed's delivery price comes from the distance between two areas (`delivery_*` settings). Riders keep `rider_share_bps` of it, also
  when an offer made it cheaper for the customer. A shop with its own riders sets and keeps its own fee.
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

## Server

- Every action starts with `gate(...)`, and every page with a policy in `ROUTE_POLICIES`. Tests list both; a new one must be added.
- Actions return `done(...)`, `failed(text, field)` or `dbFailed(error, fallback, { code: 'field' })`, so the right box is marked.
- Reads go through `answer(reply, 'what')`: "not allowed" and "not there" are `null`, a database that did not answer is an error page
  with "Try again". Never show an empty list for a failure.
- What visitors see is cached. After a change call `updateTag(CATALOGUE_TAG | FACTS_TAG | 'areas')` in the action.
- Anything that costs money or can be guessed (sign in, codes, payments, messages) has a `rateLimit` on the account, the e-mail or the
  code. A limit on an internet address is a `crowdLimit` with room for hundreds: MTN and Airtel put thousands of phones behind one.

## Screens

- Colours, type and shapes are tokens in `src/app/globals.css`: zobo `#B5124E`, deep zobo `#6E0B33`, cucumber `#CDF58F`, leaf
  `#1D7A3A`, petal `#FBF4F7`, ink `#2A0F1C`; Unbounded for headings and prices, Archivo for text. The torn receipt edge and the
  signature are Creed's marks. Use them where a thing is paid or signed, not as decoration.
- Classes only. The page's security rules block inline styles.
- Phones first (390 px wide). A list in a `grid` starts with `grid-cols-1`, or long names push the page wider than the phone.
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
- `scripts/fake-paystack.mjs` stands in for Paystack. Amounts choose what it does with a refund: ending in 666 it says no the first
  time, in 777 it waits for an account number, in 888 it never answers. Account numbers ending in 0000 do not exist.

## How some things work

- **Accounts.** Three doors: `/signup`, `/apply` (shop) and `/rider-apply`. All ask for the birthday and confirm the e-mail with a code or
  the link. Shop and rider accounts do not shop. Creed's team needs an authenticator app.
- **Places.** An area is a part of town; a spot is a known place in it (a gate, a hostel, a market). Both can be pasted as a list under
  Places. An address at a spot needs no street. Creed's own delivery is offered once one rider is approved.
- **Orders.** Paid orders wait at most `vendor_response_hours` of opening time for the shop. Unpaid ones end after
  `unpaid_order_expiry_minutes`. Only `app_private.step_order` changes a status.
- **Handover.** Shop, rider and customer sign, and the signature must look like the saved one. Or one scans the other's code.
- **Riders of a shop.** A code from the shop joins them. Somebody new then rides for that shop only; a Creed rider keeps Creed's
  deliveries as well (`rider_profiles.in_pool`). The shop pays for its own trips.
- **Offers.** Of a deal, a price for more pieces and the normal price, the lowest counts. A raised price ends the deal and blocks a new one
  for seven days. At least ₦150 of every order is always paid.
- **Off until the owner turns them on** (Settings): rewards for inviting friends, sponsored items, reminders about a full cart, money as a
  birthday present, splitting payments at Paystack.
- **Timers** run inside the database (`…_timers.sql`). They call the app only when something waits to be sent.

## Known and left for later

- Ten categories have no picture of their own yet and show an icon.
- The legal texts are drafts with open places in square brackets.
- Riders are approved without a check of their identity document.
