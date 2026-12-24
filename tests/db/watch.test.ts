import { createHash, randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL2,
  addToCart,
  createOrderAs,
  createUser,
  giveRole,
  mkProduct,
  mkVendor,
  payOrder,
  pool,
  withTx,
} from './helpers'
import { accept, callFails, callJson, deliveryOrder, mkRider, mkShop } from './rider-helpers'
import { paidOrder, staff } from './refund-helpers'

afterAll(async () => {
  await pool.end()
})

/** The guard on its rounds: every rule finds what it is made for, and leaves alone what only looks a little like it. */

const mark = (s: string) => createHash('sha256').update(s).digest('hex')
const rule = (c: PoolClient, name: string) =>
  c.query(`select app_private.guard_rule_${name}(now() - interval '1 hour')`)
const incident = async (c: PoolClient, kind: string, subject: string) =>
  (
    await c.query(
      `select level, status, times, story, did, link from app_private.guard_incidents where kind=$1 and subject=$2 order by id desc limit 1`,
      [kind, subject],
    )
  ).rows[0] as
    { level: string; status: string; times: number; story: string; did: string | null } | undefined
const held = async (c: PoolClient, who: string) =>
  Number(
    (
      await c.query(
        `select coalesce(sum(amount_kobo), 0) n from app_private.money_holds where lifted_at is null and (vendor_id=$1 or rider_id=$1)`,
        [who],
      )
    ).rows[0].n,
  )
/** Both accounts were opened on the same phone. */
const samePhone = async (c: PoolClient, ...people: string[]) => {
  const phone = mark(randomUUID())
  for (const id of people)
    await c.query(
      `insert into app_private.known_devices (user_id, device, name) values ($1,$2,'Chrome on Android')`,
      [id, phone],
    )
}
const order = async (c: PoolClient, cust: string, product: string) => {
  await addToCart(c, AAL2(cust), product, 1)
  const id = await createOrderAs(c, AAL2(cust), 'pickup', null)
  await payOrder(c, AAL2(cust), id)
  return id
}
const complain = (c: PoolClient, orderId: string, who: string, type: string) =>
  c.query(
    `insert into public.support_cases (order_id, reporter_id, case_type, description) values ($1,$2,$3,'It is not what I ordered')`,
    [orderId, who, type],
  )

describe('a shop that buys from itself', () => {
  it('with a gift from Creed: that money is held and the owner hears about it', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c, { status: 'PAID' })
      await c.query(
        `update public.orders set creed_discount_kobo = 50000, gift_kobo = 50000, total_kobo = total_kobo - 50000 where id=$1`,
        [x.order],
      )
      await rule(c, 'same_person')
      expect(await incident(c, 'own_shop_gift', x.order)).toBeUndefined()
      await samePhone(c, x.owner, x.cust)
      await rule(c, 'same_person')
      await rule(c, 'same_person')
      expect(await incident(c, 'own_shop_gift', x.order)).toMatchObject({ level: 'warning' })
      expect(await held(c, x.vendor)).toBe(286500) // once, not once for each round
    })
  })

  it('one order without a gift is only a note; the fourth in a week holds the money of all of them', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c, { status: 'PAID' })
      await samePhone(c, x.owner, x.cust)
      await rule(c, 'same_person')
      expect(await incident(c, 'own_shop', x.vendor)).toMatchObject({ level: 'note' })
      expect(await held(c, x.vendor)).toBe(0)
      for (let i = 0; i < 3; i++) await order(c, x.cust, x.products[0]!)
      await rule(c, 'same_person')
      expect(await incident(c, 'own_shop', x.vendor)).toMatchObject({ level: 'warning' })
      expect(await held(c, x.vendor)).toBe(286500 + 3 * 95500)
    })
  })

  it('the same phone number counts as the same person as well', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c, { status: 'PAID' })
      for (const id of [x.owner, x.cust])
        await c.query(
          `insert into public.profile_details (user_id, full_name, phone_cipher, phone_hash) values ($1,'Test Person','v1.k1.none',$2) on conflict (user_id) do update set phone_hash = excluded.phone_hash`,
          [id, mark('0803')],
        )
      await rule(c, 'same_person')
      expect(await incident(c, 'own_shop', x.vendor)).toMatchObject({ level: 'note' })
    })
  })

  it('a rider who brings a parcel to themself does not get paid for it when Creed gave the delivery away', async () => {
    await withTx(async (c) => {
      const x = await deliveryOrder(c)
      const r = await mkRider(c)
      await accept(c, r.id, x.order)
      await samePhone(c, r.id, x.cust)
      await rule(c, 'same_person')
      expect(await incident(c, 'own_delivery', r.id)).toMatchObject({ level: 'note' })
      expect(await held(c, r.id)).toBe(0)
      await c.query(
        `update public.orders set creed_discount_kobo = delivery_fee_kobo, creed_delivery_kobo = delivery_fee_kobo, total_kobo = total_kobo - delivery_fee_kobo where id=$1`,
        [x.order],
      )
      await rule(c, 'same_person')
      expect(await incident(c, 'own_delivery', r.id)).toMatchObject({ level: 'warning' })
      expect(await held(c, r.id)).toBe(40000)
    })
  })

  it('money of an order that was stopped is not held any longer', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c, { status: 'PAID' })
      await c.query(
        `select app_private.hold_money($1,null,$2,$3::bigint,'Order came from the shop''s own phone')`,
        [x.vendor, x.order, 1000],
      )
      await c.query(`update public.orders set status='CANCELLED' where id=$1`, [x.order])
      await c.query(`update app_private.guard_state set watched_at = now() - interval '5 minutes'`)
      await c.query(`select app_private.guard_watch()`)
      expect(await held(c, x.vendor)).toBe(0)
    })
  })
})

describe('one person with many accounts', () => {
  it('inviting yourself: two are not reported, three are', async () => {
    await withTx(async (c) => {
      const me = await createUser(c, 'me')
      const others = [await createUser(c, 'a'), await createUser(c, 'b'), await createUser(c, 'c')]
      await samePhone(c, me, ...others)
      const invite = (id: string) =>
        c.query(`insert into public.referrals (referred_id, referrer_id) values ($1,$2)`, [id, me])
      await invite(others[0]!)
      await invite(others[1]!)
      await rule(c, 'gifts')
      expect(await incident(c, 'own_friends', me)).toBeUndefined()
      await invite(others[2]!)
      await rule(c, 'gifts')
      expect(await incident(c, 'own_friends', me)).toMatchObject({ level: 'warning' })
    })
  })

  it('six accounts on one phone are a note, twelve a warning, five a family', async () => {
    await withTx(async (c) => {
      const phone = mark('a phone in a shop')
      const add = async (n: number) => {
        for (let i = 0; i < n; i++)
          await c.query(
            `insert into app_private.known_devices (user_id, device, name) values ($1,$2,'Chrome on Android')`,
            [await createUser(c, 'many'), phone],
          )
        await rule(c, 'gifts')
        return (await incident(c, 'many_accounts', phone.slice(0, 16)))?.level
      }
      expect(await add(5)).toBeUndefined()
      expect(await add(1)).toBe('note')
      expect(await add(6)).toBe('warning')
    })
  })
})

describe('complaints', () => {
  it('a customer whose parcels "never come", again and again', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c)
      const orders = [x.order]
      for (let i = 0; i < 2; i++) orders.push(await order(c, x.cust, x.products[0]!))
      for (const [i, id] of orders.entries()) {
        await complain(c, id, x.cust, 'not_received')
        await rule(c, 'complaints')
        const found = await incident(c, 'never_came', x.cust)
        if (i < 2) expect(found).toBeUndefined()
        else expect(found).toMatchObject({ level: 'warning' })
      }
    })
  })

  it('a rider whose parcels do not arrive at three different people', async () => {
    await withTx(async (c) => {
      const shop = await mkShop(c)
      const r = await mkRider(c)
      for (let i = 0; i < 3; i++) {
        expect(await incident(c, 'lost_parcels', r.id)).toBeUndefined()
        const x = await deliveryOrder(c, { shop })
        await accept(c, r.id, x.order)
        await complain(c, x.order, x.cust, 'not_received')
        await rule(c, 'complaints')
      }
      expect(await incident(c, 'lost_parcels', r.id)).toMatchObject({ level: 'warning' })
    })
  })

  it('a shop that four different people complain about; one angry person is not enough', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c)
      for (const type of ['quality', 'damaged', 'wrong_item', 'missing_item'])
        await complain(c, x.order, x.cust, type)
      await rule(c, 'complaints')
      expect(await incident(c, 'bad_shop', x.vendor)).toBeUndefined()
      for (let i = 0; i < 3; i++) {
        const cust = await createUser(c, 'cust')
        await complain(c, await order(c, cust, x.products[0]!), cust, 'quality')
      }
      await rule(c, 'complaints')
      expect(await incident(c, 'bad_shop', x.vendor)).toMatchObject({ level: 'warning' })
    })
  })
})

describe('riders, the team, cards', () => {
  it('parcels handed over two kilometres away, three times in a week', async () => {
    await withTx(async (c) => {
      const shop = await mkShop(c)
      const r = await mkRider(c)
      for (let i = 0; i < 3; i++) {
        const x = await deliveryOrder(c, { shop })
        const { assignment_id } = await accept(c, r.id, x.order)
        await c.query(
          `insert into public.delivery_locations (order_id, assignment_id, rider_id, vendor_id, lat, lng, accuracy_m, source) values ($1,$2,$3,$4,0.03,0.01,20,'rider_phone')`,
          [x.order, assignment_id, r.id, shop.vendor],
        )
        await rule(c, 'far')
        const found = await incident(c, 'far_from_door', r.id)
        if (i < 2) expect(found).toBeUndefined()
        else expect(found).toMatchObject({ level: 'warning' })
      }
    })
  })

  it('somebody of the team who opens eighty people in an hour is locked out; an administrator is only reported', async () => {
    await withTx(async (c) => {
      const [support, boss, calm] = [
        await staff(c, 'support_agent'),
        await staff(c, 'platform_admin'),
        await staff(c, 'support_agent'),
      ]
      const look = (who: string, n: number) =>
        c.query(
          `insert into public.audit_events (actor_id, action, entity_type, entity_id) select $1, 'admin.user_viewed', 'user', gen_random_uuid()::text from generate_series(1, $2::int)`,
          [who, n],
        )
      await look(support, 80)
      await look(boss, 80)
      await look(calm, 79)
      await rule(c, 'team')
      const locked = await c.query(
        `select user_id from app_private.account_locks where user_id = any($1::uuid[])`,
        [[support, boss, calm]],
      )
      expect(locked.rows.map((r) => r.user_id)).toEqual([support])
      expect(await incident(c, 'data_collector', support)).toMatchObject({ level: 'danger' })
      expect(await incident(c, 'data_collector', boss)).toMatchObject({ level: 'danger' })
      expect(await incident(c, 'data_collector', calm)).toBeUndefined()
    })
  })

  it('a new shop with a lot of money from few new people: held until somebody has called them', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c, { status: 'PAID' })
      const dear = await mkProduct(c, x.vendor, { price: 15_000_000 })
      const vendor = (days: number) =>
        c.query(
          `update public.vendors set approved_at = now() - make_interval(days => $2) where id=$1`,
          [x.vendor, days],
        )
      await order(c, x.cust, dear)
      const other = await createUser(c, 'cust')
      await order(c, other, dear)
      await vendor(60)
      await rule(c, 'new_shop')
      expect(await incident(c, 'new_shop_money', x.vendor)).toBeUndefined()
      await vendor(5)
      // people who have been with Creed for months are no strangers
      await c.query(
        `update auth.users set created_at = now() - interval '90 days' where id = any($1::uuid[])`,
        [[x.cust, other]],
      )
      await rule(c, 'new_shop')
      expect(await incident(c, 'new_shop_money', x.vendor)).toBeUndefined()
      await c.query(`update auth.users set created_at = now() where id = any($1::uuid[])`, [
        [x.cust, other],
      ])
      await rule(c, 'new_shop')
      expect(await incident(c, 'new_shop_money', x.vendor)).toMatchObject({ level: 'warning' })
      expect(await held(c, x.vendor)).toBeGreaterThan(28_000_000)
    })
  })

  it('twenty payments in an hour and none of them works', async () => {
    await withTx(async (c) => {
      const [bad, fine] = [await createUser(c, 'cust'), await createUser(c, 'cust')]
      const pay = (who: string, n: number, status: string) =>
        c.query(
          `insert into public.payment_groups (customer_id, reference, items_kobo, fee_kobo, amount_kobo, status) select $1, 'TEST-' || gen_random_uuid()::text, 1000, 0, 1000, $3 from generate_series(1, $2::int)`,
          [who, n, status],
        )
      await pay(bad, 20, 'failed')
      await pay(fine, 20, 'failed')
      await pay(fine, 1, 'succeeded')
      await rule(c, 'cards')
      expect(await incident(c, 'card_testing', bad)).toMatchObject({ level: 'warning' })
      expect(await incident(c, 'card_testing', fine)).toBeUndefined()
    })
  })

  it('thirty accounts from one address that nobody confirms: fewer are let through from there', async () => {
    await withTx(async (c) => {
      const open = async (place: string, confirmed: boolean) => {
        for (let i = 0; i < 30; i++) {
          const id = await createUser(c, 'false', { mfa: false })
          if (!confirmed)
            await c.query(`update auth.users set email_confirmed_at = null where id=$1`, [id])
          await c.query(
            `insert into app_private.guard_signals (kind, place, account, at) values ('signed_up',$1,$2, now() - interval '30 minutes')`,
            [place, id],
          )
        }
      }
      await open('place-of-a-bot', false)
      await open('place-of-a-school', true)
      await rule(c, 'sign_ups')
      const blocks = await c.query(
        `select place, accounts from app_private.guard_blocks where place like 'place-of-%'`,
      )
      expect(blocks.rows).toEqual([{ place: 'place-of-a-bot', accounts: true }])
    })
  })
})

describe('the rules themselves', () => {
  it('somebody who changes a function, a permission or a table by hand is noticed; the owner can say it was them', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      await rule(c, 'rules') // from here on the rules of now are the right ones
      await c.query(`update app_private.guard_state set rules = app_private.rules_print()`)
      const found = async () => (await incident(c, 'rules_changed', 'database'))?.status
      await rule(c, 'rules')
      expect(await found()).not.toBe('open')
      for (const [change, back] of [
        [
          `create function public.sneaky() returns int language sql as 'select 1'`,
          `drop function public.sneaky()`,
        ],
        [`grant select on public.orders to anon`, `revoke select on public.orders from anon`],
        [
          `alter table app_private.account_locks disable row level security`,
          `alter table app_private.account_locks enable row level security`,
        ],
        [
          `create policy "all_open" on public.orders for select to anon using (true)`,
          `drop policy "all_open" on public.orders`,
        ],
        [
          `alter table public.orders disable trigger orders_touch`,
          `alter table public.orders enable trigger orders_touch`,
        ],
      ]) {
        await c.query(change!)
        await rule(c, 'rules')
        expect(await found(), change).toBe('open')
        expect((await incident(c, 'rules_changed', 'database'))!.level).toBe('danger')
        await c.query(back!)
        await rule(c, 'rules')
        expect(await found(), back).toBe('handled')
      }
      await c.query(`create function public.ours() returns int language sql as 'select 1'`)
      await rule(c, 'rules')
      await callJson(c, AAL2(boss), `select public.guard_accept_rules() r`)
      await rule(c, 'rules')
      expect(await found()).toBe('handled')
    })
  })
})

describe('the round and the check at night', () => {
  it('every rule works, on an ordinary day and on an empty one', async () => {
    await withTx(async (c) => {
      await c.query(`delete from app_private.guard_incidents where kind='rule_failed'`)
      for (const ago of ['5 minutes', '10 days']) {
        await c.query(`update app_private.guard_state set watched_at = now() - $1::interval`, [ago])
        await c.query(`select app_private.guard_watch()`)
      }
      const failed = await c.query(
        `select subject, story from app_private.guard_incidents where kind='rule_failed'`,
      )
      expect(failed.rows).toEqual([])
      const at = await c.query(
        `select watched_at > now() - interval '1 minute' fresh from app_private.guard_state`,
      )
      expect(at.rows[0].fresh).toBe(true)
    })
  })

  it('a rule that breaks is reported, and the others go on', async () => {
    await withTx(async (c) => {
      await c.query(`create or replace function app_private.guard_rule_gifts(p_from timestamptz) returns void
        language plpgsql security definer set search_path to '' as $$ begin perform 1 / 0; end $$`)
      const x = await paidOrder(c, { status: 'PAID' })
      await samePhone(c, x.owner, x.cust)
      await c.query(`update app_private.guard_state set watched_at = now() - interval '5 minutes'`)
      await c.query(`select app_private.guard_watch()`)
      expect((await incident(c, 'rule_failed', 'gifts'))!.story).toContain('division by zero')
      expect(await incident(c, 'own_shop', x.vendor)).toBeDefined()
    })
  })

  it('asks twelve questions, finds what was broken by hand, and settles it when it is right again', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c, { status: 'PAID' })
      // orders that other tests left behind do not count here
      await c.query(`set local session_replication_role = replica`)
      await c.query(`update public.orders set status='CANCELLED' where id <> $1`, [x.order])
      await c.query(`set local session_replication_role = origin`)
      const answers = async () => {
        await c.query(`select app_private.guard_check()`)
        const r = await c.query(`select name, ok, said from app_private.guard_checks order by sort`)
        return Object.fromEntries(
          (r.rows as { name: string; ok: boolean; said: string }[]).map((q) => [q.name, q]),
        )
      }
      const before = await answers()
      expect(Object.keys(before)).toHaveLength(12)
      for (const q of ['paid', 'refunds', 'payouts', 'walls', 'second_key'])
        expect(before[q], q).toMatchObject({ ok: true })

      // an order that went on without money
      const number = (
        await c.query(`select order_number from public.orders where id=$1`, [x.order])
      ).rows[0].order_number as string
      await c.query(
        `update public.orders set items_total_kobo = items_total_kobo + 100000, total_kobo = total_kobo + 100000 where id=$1`,
        [x.order],
      )
      // a shop that was paid more than it earned
      await c.query(
        `insert into public.shop_payments (vendor_id, amount_kobo, paid_by) values ($1, 500000, $2)`,
        [x.vendor, x.owner],
      )
      // a table somebody opened to strangers
      await c.query(`grant select on public.vendor_bank_accounts to anon`)
      // the second key is gone
      await c.query(`delete from app_private.door_keys`)
      const after = await answers()
      expect(after['paid']).toMatchObject({ ok: false })
      expect(after['paid']!.said).toContain(number)
      expect(after['payouts']).toMatchObject({ ok: false })
      expect(after['walls']!.said).toContain('vendor_bank_accounts')
      expect(after['second_key']).toMatchObject({ ok: false })
      expect(await incident(c, 'check_failed', 'walls')).toMatchObject({
        level: 'danger',
        status: 'open',
      })
      await c.query(`revoke select on public.vendor_bank_accounts from anon`)
      expect((await answers())['walls']).toMatchObject({ ok: true })
      expect((await incident(c, 'check_failed', 'walls'))!.status).toBe('handled')
    })
  })

  it('the owner may ask for it three times a minute', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      await c.query(`delete from app_private.rate_limits where key='guard:check-now'`)
      const NOW = `select public.guard_check_now() r`
      for (let i = 0; i < 3; i++) await callJson(c, AAL2(boss), NOW)
      expect((await callFails(c, AAL2(boss), NOW)).message).toBe('slow_down')
    })
  })

  it('the first page of the office says how many things wait', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      const open = async () =>
        Number(
          (await callJson(c, AAL2(boss), `select public.admin_overview() r`)).guard_open as number,
        )
      const before = await open()
      for (const level of ['note', 'warning', 'danger'])
        await c.query(
          `select app_private.guard_report('test_kind',$1,$1,'A test title','Something happened.')`,
          [level],
        )
      expect(await open()).toBe(before + 2)
    })
  })
})

describe('a team member who joins a shop by invitation', () => {
  it('is asked first; yes makes them staff, no changes nothing, and nobody answers for somebody else', async () => {
    await withTx(async (c) => {
      const owner = await createUser(c, 'owner')
      const v = await mkVendor(c, { owner })
      const [yes, no, thief] = [
        await createUser(c, 'yes'),
        await createUser(c, 'no'),
        await createUser(c, 'thief'),
      ]
      const emailOf = async (id: string) =>
        (await c.query(`select email from auth.users where id=$1`, [id])).rows[0].email as string
      const ADD = `select public.vendor_add_staff($1,$2) r`
      for (const id of [yes, no]) await callJson(c, AAL2(owner), ADD, [v.id, await emailOf(id)])
      // an address nobody has gets the same silent answer
      await callJson(c, AAL2(owner), ADD, [v.id, 'nobody-has-this@example.test'])
      const working = async () =>
        (
          await c.query(`select user_id from public.vendor_staff where vendor_id=$1`, [v.id])
        ).rows.map((r) => r.user_id as string)
      expect(await working()).toEqual([owner])
      const mine = async (id: string) =>
        (await callJson(c, AAL2(id), `select public.my_team_invites() r`)) as { id: string }[]
      expect(await mine(thief)).toEqual([])
      const [a, b] = [(await mine(yes))[0]!.id, (await mine(no))[0]!.id]
      const ANSWER = `select public.team_invite_answer($1,$2) r`
      expect((await callFails(c, AAL2(thief), ANSWER, [a, true])).message).toBe('invite_gone')
      await callJson(c, AAL2(yes), ANSWER, [a, true])
      await callJson(c, AAL2(no), ANSWER, [b, false])
      expect((await working()).sort()).toEqual([owner, yes].sort())
      expect((await callFails(c, AAL2(yes), ANSWER, [a, true])).message).toBe('invite_gone')
      // somebody of Creed's own team, or of another shop, is never drawn in
      const helper = await createUser(c, 'support')
      await giveRole(c, helper, 'support_agent')
      await callJson(c, AAL2(owner), ADD, [v.id, await emailOf(helper)])
      expect(await mine(helper)).toEqual([])
    })
  })
})
