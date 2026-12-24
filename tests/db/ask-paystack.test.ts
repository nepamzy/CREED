import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  addToCart,
  applyEvent,
  as,
  createOrderAs,
  createUser,
  failure,
  fixPricing,
  mkProduct,
  mkVendor,
  pool,
  prepare,
  withTx,
} from './helpers'

afterAll(async () => {
  await pool.end()
})

async function opened(c: PoolClient) {
  await fixPricing(c, { delivery: 50000 })
  const cust = await createUser(c, 'cust')
  const v = await mkVendor(c, { owner: await createUser(c, 'owner') })
  await addToCart(c, AAL2(cust), await mkProduct(c, v.id, { price: 250000, stock: 10 }), 1)
  const order = await createOrderAs(c, AAL2(cust), 'pickup')
  const pay = await prepare(c, AAL2(cust), order)
  await c.query(`select public.payment_set_access_code($1, 'ac_test')`, [pay.reference])
  return { cust, order, pay }
}
const due = async (c: PoolClient) =>
  (await c.query(`select public.payments_to_check(100) r`)).rows[0].r as string[]
const age = (c: PoolClient, ref: string, minutes: number) =>
  c.query(
    `update public.payment_groups set created_at = now() - make_interval(mins => $2) where reference = $1`,
    [ref, minutes],
  )
const answered = (c: PoolClient, ref: string, minutesAgo = 0) =>
  c
    .query(`select public.payment_checked($1)`, [ref])
    .then(() =>
      c.query(
        `update app_private.payment_checks set checked_at = now() - make_interval(mins => $2) where reference = $1`,
        [ref, minutesAgo],
      ),
    )
const over = (c: PoolClient, order: string, minutesAgo: number) =>
  c.query(`update public.orders set expires_at = now() - make_interval(mins => $2) where id = $1`, [
    order,
    minutesAgo,
  ])
const drop = (c: PoolClient) => c.query(`select public.expire_unpaid_orders()`)
const status = async (c: PoolClient, id: string) =>
  (await c.query(`select status from public.orders where id = $1`, [id])).rows[0].status as string
const state = (c: PoolClient, who: string, order: string) =>
  as(
    c,
    AAL2(who),
    async () =>
      (await c.query(`select public.my_payment_state($1) r`, [order])).rows[0].r as string,
  )

describe('Creed asks Paystack by itself', () => {
  it('about every open payment, less often as it gets older, and never about one that is settled', async () => {
    await withTx(async (c) => {
      const { pay } = await opened(c)
      expect(await due(c)).not.toContain(pay.reference) // seconds old: the customer is still typing
      await age(c, pay.reference, 3)
      expect(await due(c)).toContain(pay.reference)
      await answered(c, pay.reference)
      expect(await due(c)).not.toContain(pay.reference)
      await age(c, pay.reference, 600)
      await answered(c, pay.reference, 60)
      expect(await due(c)).not.toContain(pay.reference)
      await answered(c, pay.reference, 210)
      expect(await due(c)).toContain(pay.reference)
      await age(c, pay.reference, 3 * 24 * 60)
      expect(await due(c)).not.toContain(pay.reference)
      await age(c, pay.reference, 600)
      await applyEvent(c, 'ask-1', 'charge.success', pay.reference, Number(pay.amount_kobo))
      expect(await due(c)).not.toContain(pay.reference)
    })
  })

  it('wakes the app up for it', async () => {
    await withTx(async (c) => {
      const { pay } = await opened(c)
      await age(c, pay.reference, 3)
      const { rows } = await c.query(`select app_private.app_has_work() r`)
      expect(rows[0].r).toBe(true)
    })
  })

  it('before an order is dropped, but not for ever', async () => {
    await withTx(async (c) => {
      const { order, pay } = await opened(c)
      await age(c, pay.reference, 33)
      await answered(c, pay.reference, 5)
      await over(c, order, 3)
      await drop(c)
      expect(await status(c, order)).toBe('PENDING_PAYMENT')
      expect(await due(c)).toContain(pay.reference)
      await answered(c, pay.reference) // the last word: no money
      await drop(c)
      expect(await status(c, order)).toBe('CANCELLED')
    })
    await withTx(async (c) => {
      const { order } = await opened(c)
      await over(c, order, 11) // Paystack never answered
      await drop(c)
      expect(await status(c, order)).toBe('CANCELLED')
    })
  })

  it('an order that nobody tried to pay ends at once', async () => {
    await withTx(async (c) => {
      const { order } = await opened(c)
      await c.query(`update public.payment_groups set access_code = null`)
      await over(c, order, 1)
      await drop(c)
      expect(await status(c, order)).toBe('CANCELLED')
    })
  })
})

describe('what the customer hears', () => {
  it('about their own payments only', async () => {
    await withTx(async (c) => {
      const { cust, order, pay } = await opened(c)
      expect(await state(c, cust, order)).toBe('open')
      const stranger = AAL2(await createUser(c, 'stranger'))
      for (const who of [stranger, AAL1(cust), null])
        expect(
          (await as(c, who, () => failure(c, `select public.my_payment_state($1)`, [order]))).code,
        ).toBe(PRIV_DENIED)
      await over(c, order, 11)
      await drop(c)
      expect(await state(c, cust, order)).toBe('open')
      await applyEvent(c, 'ask-2', 'charge.success', pay.reference, Number(pay.amount_kobo))
      expect(await state(c, cust, order)).toBe('too_late')
    })
    await withTx(async (c) => {
      const { cust, order, pay } = await opened(c)
      await applyEvent(c, 'ask-3', 'charge.success', pay.reference, 100)
      expect(await state(c, cust, order)).toBe('wrong_amount')
    })
    await withTx(async (c) => {
      const { cust, order, pay } = await opened(c)
      await applyEvent(c, 'ask-4', 'charge.success', pay.reference, Number(pay.amount_kobo))
      expect(await state(c, cust, order)).toBe('paid')
    })
  })

  it('nobody but the app sees or changes the list', async () => {
    await withTx(async (c) => {
      const { cust, pay } = await opened(c)
      for (const who of [AAL2(cust), null]) {
        for (const sql of [
          `select public.payments_to_check(5)`,
          `select public.payment_checked('${pay.reference}')`,
          `select * from app_private.payment_checks`,
        ])
          expect((await as(c, who, () => failure(c, sql))).code).toBe(PRIV_DENIED)
      }
    })
  })
})
