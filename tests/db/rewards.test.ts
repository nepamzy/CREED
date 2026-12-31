import { afterAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  addToCart,
  createOrderAs,
  createUser,
  fixPricing,
  giveRole,
  mkProduct,
  mkVendor,
  payOrder,
  pool,
  setSetting,
  svc,
  withTx,
} from './helpers'
import { callFails, callJson } from './rider-helpers'
import { letters } from '../random'

afterAll(async () => {
  await pool.end()
})

/** What brings customers back: friends, store credit, birthdays, a reminder, the same order again. */

const balance = async (c: PoolClient, user: string) =>
  Number((await c.query(`select app_private.credit_balance($1) n`, [user])).rows[0].n)
const notes = async (c: PoolClient, user: string) =>
  (
    await c.query(`select title from public.notifications where user_id=$1 order by id`, [user])
  ).rows.map((r) => r.title as string)
const details = (
  c: PoolClient,
  user: string,
  o: { name: string; birthday?: string; phone?: string },
) =>
  c.query(
    `insert into public.profile_details (user_id, full_name, birthday, phone_hash, phone_cipher) values ($1,$2,$3,$4,$5)
     on conflict (user_id) do update set full_name=excluded.full_name, birthday=excluded.birthday, phone_hash=excluded.phone_hash`,
    [
      user,
      o.name,
      o.birthday ?? '1999-04-02',
      o.phone ?? null,
      `v1.k1.${'A'.repeat(16)}.${'B'.repeat(24)}`,
    ],
  )
async function shopWith(c: PoolClient, price: number) {
  await fixPricing(c)
  const vendor = await mkVendor(c, { owner: await createUser(c, 'owner') })
  return { vendor: vendor.id, item: await mkProduct(c, vendor.id, { price, stock: 100 }) }
}
const preview = (c: PoolClient, user: string, vendor: string, credit = false) =>
  callJson(c, AAL2(user), `select public.checkout_preview($1::jsonb, null, false, null, $2) r`, [
    JSON.stringify({ [vendor]: 'pickup' }),
    credit,
  ]) as Promise<{
    gift_kobo: number
    credit_kobo: number
    credit_balance_kobo: number
    total_kobo: number
  }>
const order = async (c: PoolClient, user: string, vendor: string, credit = false) =>
  (
    await callJson(
      c,
      AAL2(user),
      `select public.create_orders($1::jsonb, null, $2, false, null, null, $3) r`,
      [JSON.stringify({ [vendor]: 'pickup' }), `key-${randomUUID()}`, credit],
    )
  ).orders[0].id as string
async function finish(c: PoolClient, id: string) {
  await c.query(`update public.orders set status='PICKUP_AWAITING_HANDOVER' where id=$1`, [id])
  await c.query(
    `select app_private.step_order($1,'PICKUP_AWAITING_HANDOVER','COMPLETED',null,'test_completed')`,
    [id],
  )
}

describe('inviting friends', () => {
  const rules = async (c: PoolClient) => {
    await setSetting(c, 'referral_enabled', true)
    await setSetting(c, 'referral_give_kobo', 50000)
    await setSetting(c, 'referral_get_kobo', 60000)
    await setSetting(c, 'referral_min_order_kobo', 500000)
  }
  /** Somebody who signed up through the link of a friend. */
  const friendOf = async (c: PoolClient, code: string) => {
    const id = randomUUID()
    await c.query(
      `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
       values ($1,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',$2,'',now(),'{}'::jsonb,$3::jsonb,now(),now())`,
      [id, `friend-${id}@example.test`, JSON.stringify({ ref: code })],
    )
    return id
  }
  const codeOf = async (c: PoolClient, user: string) =>
    (await callJson(c, AAL2(user), `select public.my_rewards() r`)).code as string

  it('everybody has one code; a visitor only learns a first name, and nothing while it is switched off', async () => {
    await withTx(async (c) => {
      await rules(c)
      const ada = await createUser(c, 'ada')
      await details(c, ada, { name: 'Ada Obi' })
      const code = await codeOf(c, ada)
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{7}$/)
      expect(await codeOf(c, ada)).toBe(code)
      const check = (q: string) => callJson(c, null, `select public.referral_check($1) r`, [q])
      expect(await check(` ${code.toLowerCase()} `)).toEqual({
        from: 'Ada',
        give_kobo: 50000,
        min_order_kobo: 500000,
      })
      expect(await check('NOSUCH1')).toBeNull()
      await setSetting(c, 'referral_enabled', false)
      expect(await check(code)).toBeNull()
      expect((await callFails(c, AAL1(ada), `select public.my_rewards()`)).code).toBe(PRIV_DENIED)
      expect((await callFails(c, null, `select public.my_rewards()`)).code).toBe(PRIV_DENIED)
    })
  })

  it('the friend gets the gift on a first order that is big enough; the other is thanked once, when it has arrived', async () => {
    await withTx(async (c) => {
      await rules(c)
      const ada = await createUser(c, 'ada')
      const friend = await friendOf(c, await codeOf(c, ada))
      const s = await shopWith(c, 400000)
      await addToCart(c, AAL2(friend), s.item, 1)
      expect((await preview(c, friend, s.vendor)).gift_kobo).toBe(0)
      await addToCart(c, AAL2(friend), s.item, 1)
      expect(await preview(c, friend, s.vendor)).toMatchObject({
        gift_kobo: 50000,
        total_kobo: 750000,
      })
      const first = await order(c, friend, s.vendor)
      expect(await balance(c, ada)).toBe(0) // nothing for an order that is only placed
      await payOrder(c, AAL2(friend), first)
      expect(await balance(c, ada)).toBe(0)
      await finish(c, first)
      expect(await balance(c, ada)).toBe(60000)
      expect(await notes(c, ada)).toContain('Your friend ordered')
      // the shop is paid in full: the gift is Creed's
      expect(
        Number(
          (
            await c.query(`select due_kobo from public.order_settlement_lines where order_id=$1`, [
              first,
            ])
          ).rows[0].due_kobo,
        ),
      ).toBe(800000 - 36000)
      await addToCart(c, AAL2(friend), s.item, 2)
      expect((await preview(c, friend, s.vendor)).gift_kobo).toBe(0)
      await finish(c, await createOrderAs(c, AAL2(friend)))
      expect(await balance(c, ada)).toBe(60000)
      expect(await callJson(c, AAL2(ada), `select public.my_rewards() r`)).toMatchObject({
        invited: 1,
        rewarded: 1,
        balance_kobo: 60000,
      })
    })
  })

  it('a second account with the same phone number earns nobody anything', async () => {
    await withTx(async (c) => {
      await rules(c)
      const ada = await createUser(c, 'ada')
      await details(c, ada, { name: 'Ada Obi', phone: 'ab'.repeat(32) })
      const again = await friendOf(c, await codeOf(c, ada))
      await details(c, again, { name: 'Ada Again', phone: 'ab'.repeat(32) })
      const s = await shopWith(c, 600000)
      await addToCart(c, AAL2(again), s.item, 1)
      expect((await preview(c, again, s.vendor)).gift_kobo).toBe(0)
      await finish(c, await order(c, again, s.vendor))
      expect(await balance(c, ada)).toBe(0)
      expect(
        (await c.query(`select status from public.referrals where referred_id=$1`, [again])).rows[0]
          .status,
      ).toBe('void')
    })
  })
})

describe('store credit', () => {
  it('an administrator gives it with a reason; it pays at checkout and comes back when the order is cancelled', async () => {
    await withTx(async (c) => {
      const admin = await createUser(c, 'adm')
      await giveRole(c, admin, 'platform_admin')
      const support = await createUser(c, 'sup')
      await giveRole(c, support, 'support_agent')
      const cust = await createUser(c, 'cust')
      const GIVE = `select public.admin_give_credit($1,$2,$3) r`
      for (const who of [support, cust])
        expect((await callFails(c, AAL2(who), GIVE, [cust, 1000, 'Because I can'])).code).toBe(
          PRIV_DENIED,
        )
      for (const [args, message] of [
        [[cust, 0, 'A good reason'], /invalid_amount/],
        [[cust, 5000001, 'A good reason'], /invalid_amount/],
        [[cust, 30000, 'no'], /a reason is required/],
        [[admin, 30000, 'A good reason'], /cannot credit yourself/],
        [[randomUUID(), 30000, 'A good reason'], /unknown account/],
      ] as const)
        expect((await callFails(c, AAL2(admin), GIVE, [...args])).message).toMatch(message)
      await callJson(c, AAL2(admin), GIVE, [cust, 30000, 'Late delivery, sorry'])
      expect(await notes(c, cust)).toContain('You have store credit')

      const s = await shopWith(c, 100000)
      await addToCart(c, AAL2(cust), s.item, 1)
      expect(await preview(c, cust, s.vendor)).toMatchObject({
        credit_kobo: 0,
        credit_balance_kobo: 30000,
        total_kobo: 100000,
      })
      expect(await preview(c, cust, s.vendor, true)).toMatchObject({
        credit_kobo: 30000,
        total_kobo: 70000,
      })
      const id = await order(c, cust, s.vendor, true)
      expect(await balance(c, cust)).toBe(0)
      await callJson(c, AAL2(cust), `select public.cancel_unpaid_order($1) r`, [id])
      expect(await balance(c, cust)).toBe(30000)
      // what was not paid for is back in the cart: take it out before choosing anew
      await c.query(`delete from public.cart_items`)

      // there is always something left to pay, so the payment page has a payment
      await callJson(c, AAL2(admin), GIVE, [cust, 500000, 'A big thank you'])
      await addToCart(c, AAL2(cust), s.item, 1)
      expect(await preview(c, cust, s.vendor, true)).toMatchObject({
        credit_kobo: 85000,
        total_kobo: 15000,
      })
      await callJson(c, AAL2(admin), GIVE, [cust, -600000, 'Given by mistake'])
      expect(await balance(c, cust)).toBe(0) // never below nothing
    })
  })
})

describe('birthdays and reminders', () => {
  const run = (c: PoolClient, fn: string) => svc(c, () => c.query(`select public.${fn}() r`))
  const today = (c: PoolClient) =>
    c
      .query(`select to_char(now() at time zone 'Africa/Lagos', '"1996"-MM-DD') d`)
      .then((r) => r.rows[0].d as string) // 1996 had a 29 February

  it('one wish a year; money only when the owner has set some; a person who wants no offers gets no empty wish', async () => {
    await withTx(async (c) => {
      await setSetting(c, 'birthday_gift_kobo', 0)
      const ada = await createUser(c, 'ada')
      const quiet = await createUser(c, 'quiet')
      const notToday = await createUser(c, 'later')
      await details(c, ada, { name: 'Ada Obi', birthday: await today(c) })
      await details(c, quiet, { name: 'Musa Bello', birthday: await today(c) })
      await details(c, notToday, { name: 'Tomorrow Person', birthday: await today(c) })
      await c.query(`update public.profile_details set birthday = birthday + 1 where user_id=$1`, [
        notToday,
      ])
      await callJson(c, AAL2(quiet), `select public.set_offers_preference(false) r`)
      expect((await callFails(c, AAL2(ada), `select public.birthdays_run()`)).code).toBe(
        PRIV_DENIED,
      )
      await run(c, 'birthdays_run')
      await run(c, 'birthdays_run')
      expect(await notes(c, ada)).toEqual(['Happy birthday, Ada'])
      expect(await balance(c, ada)).toBe(0)
      expect(await notes(c, quiet)).toEqual([])
      expect(await notes(c, notToday)).toEqual([])

      await setSetting(c, 'birthday_gift_kobo', 50000)
      const joy = await createUser(c, 'joy')
      await details(c, joy, { name: 'Joy Danladi', birthday: await today(c) })
      await callJson(c, AAL2(joy), `select public.set_offers_preference(false) r`)
      await run(c, 'birthdays_run')
      expect(await balance(c, joy)).toBe(50000)
      expect(await notes(c, joy)).toEqual(['Happy birthday, Joy']) // money is worth telling
      expect(await balance(c, ada)).toBe(0) // had the wish already this year
    })
  })

  it('a full cart is mentioned once a week, by day, and only when the owner switched it on', async () => {
    await withTx(async (c) => {
      const s = await shopWith(c, 100000)
      const cust = await createUser(c, 'cust')
      await addToCart(c, AAL2(cust), s.item, 1)
      const old = () =>
        c.query(
          `update public.carts set updated_at = now() - interval '5 hours' where user_id=$1`,
          [cust],
        )
      await old()
      await setSetting(c, 'cart_reminders_enabled', false)
      await run(c, 'cart_reminders_run')
      expect(await notes(c, cust)).toEqual([])
      await setSetting(c, 'cart_reminders_enabled', true)
      const hour = (
        await c.query(`select extract(hour from now() at time zone 'Africa/Lagos')::int h`)
      ).rows[0].h as number
      const byDay = hour >= 9 && hour < 20 // nobody is written to at night
      await run(c, 'cart_reminders_run')
      await old()
      await run(c, 'cart_reminders_run')
      expect(await notes(c, cust)).toEqual(byDay ? ['Still in your cart'] : [])
      expect((await callFails(c, AAL2(cust), `select public.cart_reminders_run()`)).code).toBe(
        PRIV_DENIED,
      )
    })
  })
})

describe('the basket and the same order again', () => {
  it('what a visitor put in the basket comes along at sign-in; what has gone since stays behind', async () => {
    await withTx(async (c) => {
      const s = await shopWith(c, 100000)
      const gone = await mkProduct(c, s.vendor, { status: 'archived' })
      const cust = await createUser(c, 'cust')
      const merge = (items: unknown) =>
        callJson(c, AAL2(cust), `select public.cart_merge($1::jsonb) r`, [JSON.stringify(items)])
      expect(
        await merge([
          { product_id: s.item, quantity: 2 },
          { product_id: gone, quantity: 1 },
          { product_id: 'nonsense', quantity: 1 },
        ]),
      ).toBe(1)
      expect(await merge({ product_id: s.item })).toBe(0)
      expect(
        await merge(Array.from({ length: 31 }, () => ({ product_id: s.item, quantity: 1 }))),
      ).toBe(0)
      const rows = await c.query(
        `select i.quantity from public.cart_items i join public.carts k on k.id=i.cart_id where k.user_id=$1`,
        [cust],
      )
      expect(rows.rows).toEqual([{ quantity: 2 }])
    })
  })

  it('order again puts the same things in the cart and names what is not sold any more', async () => {
    await withTx(async (c) => {
      const s = await shopWith(c, 100000)
      const bread = await mkProduct(c, s.vendor, { name: 'Bread', price: 50000 })
      const cust = await createUser(c, 'cust')
      await addToCart(c, AAL2(cust), s.item, 3)
      await addToCart(c, AAL2(cust), bread, 1)
      const id = await createOrderAs(c, AAL2(cust))
      await c.query(`update public.products set status='archived' where id=$1`, [bread])
      const AGAIN = `select public.order_again($1) r`
      expect((await callFails(c, AAL2(await createUser(c, 'nosy')), AGAIN, [id])).code).toBe(
        PRIV_DENIED,
      )
      expect(await callJson(c, AAL2(cust), AGAIN, [id])).toEqual({ added: 1, gone: ['Bread'] })
    })
  })

  it('searches are kept without the person; a phone number or an address typed by mistake is not kept', async () => {
    await withTx(async (c) => {
      const word = `zobo ${letters(6)}`
      const note = (q: string) => svc(c, () => c.query(`select public.search_note($1, 0)`, [q]))
      await note(`  ${word.toUpperCase()} `)
      await note(word)
      await note('call 08031234567')
      await note('ada@example.test')
      await note('x')
      const kept = (
        await c.query(
          `select words, times from app_private.search_counts where words = $1 or words ~ '[0-9]{7,}|@' or char_length(words) < 2`,
          [word],
        )
      ).rows
      expect(kept).toEqual([{ words: word, times: 2 }])
      const columns = (
        await c.query(
          `select attname from pg_attribute where attrelid='app_private.search_counts'::regclass and attnum > 0 and not attisdropped`,
        )
      ).rows.map((r) => r.attname as string)
      expect(columns.filter((x) => /user|person|ip/.test(x))).toEqual([])
    })
  })
})
