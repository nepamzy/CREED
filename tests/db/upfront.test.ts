import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { upfrontKobo } from '@/lib/upfront'
import {
  AAL2,
  addToCart,
  checkoutInput,
  createUser,
  giveRole,
  payOrder,
  pool,
  setSetting,
  withTx,
} from './helpers'
import {
  accept,
  callFails,
  callJson,
  collect,
  mkShop,
  mkRider,
  orderStatus,
  rider,
  vendorAct,
} from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

async function arrive(c: PoolClient, rid: string, assignment: string) {
  await callJson(c, rider(rid), `select public.rider_start_route($1) r`, [assignment])
  await callJson(c, rider(rid), `select public.rider_tap_arrived($1) r`, [assignment])
}

const FEE = 50_000
const SET = `select public.shop_premises_set($1,$2,$3,$4) r`
const DECIDE = `select public.admin_premises_decide($1,$2) r`

async function town(c: PoolClient, percent: number | null = 70) {
  const s = await mkShop(c)
  await c.query(`update public.vendors set delivery_by='shop', delivery_fee_kobo=$2 where id=$1`, [
    s.vendor,
    FEE,
  ])
  await setSetting(c, 'pay_on_delivery_enabled', true)
  await setSetting(c, 'ordering_open', true)
  const admin = await createUser(c, 'admin')
  await giveRole(c, admin, 'platform_admin')
  if (percent !== null)
    await callJson(c, AAL2(s.owner), SET, [s.vendor, '12 Kachia Road', 'B4', percent])
  const cust = await createUser(c, 'cust')
  return { ...s, admin, cust }
}
type Town = Awaited<ReturnType<typeof town>>
const allow = (c: PoolClient, t: Town, on = true) =>
  callJson(c, AAL2(t.admin), DECIDE, [t.vendor, on])

async function place(c: PoolClient, t: Town, upfront: boolean) {
  await addToCart(c, AAL2(t.cust), t.product, 1)
  const input = await checkoutInput(c, t.cust, 'delivery', t.point)
  const made = await callJson(
    c,
    AAL2(t.cust),
    `select public.create_orders($1::jsonb,$2,$3,true,p_upfront => $4) r`,
    [input.choices, input.address, `key-${randomUUID()}`, upfront],
  )
  return made.orders[0] as { id: string; pay_on_delivery: boolean }
}
const row = async (c: PoolClient, id: string) =>
  (
    await c.query(
      `select total_kobo::int total, upfront_kobo::int up, payment_timing timing from public.orders where id=$1`,
      [id],
    )
  ).rows[0] as { total: number; up: number | null; timing: string }
const view = (c: PoolClient, t: Town, id: string) =>
  callJson(c, AAL2(t.cust), `select public.order_payment_view($1) r`, [id])

describe('paying part before delivery', () => {
  it('is off until the owner has allowed the shop, and again after it moves', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      const offered = async () =>
        (await callJson(c, AAL2(t.cust), `select public.checkout_upfront($1) r`, [
          [t.vendor],
        ])) as object
      expect(await offered()).toEqual({})
      const early = await place(c, t, true)
      expect(early.pay_on_delivery).toBe(true)
      expect((await row(c, early.id)).up).toBeNull()

      // neither the shop nor a helper of the team can allow it
      const support = await createUser(c, 'support')
      await giveRole(c, support, 'support_agent')
      for (const who of [t.owner, t.cust, support])
        expect(await callFails(c, AAL2(who), DECIDE, [t.vendor, true])).toBeTruthy()
      await allow(c, t)
      expect(await offered()).toEqual({ [t.vendor]: { percent: 70, only: false } })
      // the percent is the shop's to change; a new address has to be seen again
      await callJson(c, AAL2(t.owner), SET, [t.vendor, '12 Kachia Road', 'B4', 100])
      expect(await offered()).toEqual({ [t.vendor]: { percent: 100, only: false } })
      await callJson(c, AAL2(t.owner), SET, [t.vendor, '3 Junction Road', 'B4', 100])
      expect(await offered()).toEqual({})
      expect(
        (await callFails(c, AAL2(t.owner), SET, [t.vendor, '3 Junction Road', 'B4', 5])).message,
      ).toContain('premises_percent')
    })
  })

  it('leaves the choice to the customer', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      await allow(c, t)
      const later = await place(c, t, false)
      expect(later.pay_on_delivery).toBe(true)
      expect(await orderStatus(c, later.id)).toBe('PAID')
    })
  })

  it('takes no order without the part at a shop the owner made payment first only', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      const ONLY = `select public.admin_premises_only($1,$2) r`
      const first = async () =>
        (await c.query(`select public.pays_first($1) r`, [t.vendor])).rows[0].r as number | null
      // not before the shop has been seen, and never by the shop itself
      expect((await callFails(c, AAL2(t.admin), ONLY, [t.vendor, true])).message).toContain(
        'premises_not_approved',
      )
      await allow(c, t)
      expect(await callFails(c, AAL2(t.owner), ONLY, [t.vendor, true])).toBeTruthy()
      await callJson(c, AAL2(t.admin), ONLY, [t.vendor, true])
      expect(await first()).toBe(70)

      // asking for pay on delivery changes nothing
      const made = await place(c, t, false)
      expect(made.pay_on_delivery).toBe(false)
      expect((await row(c, made.id)).up).toBeGreaterThan(0)
      expect(await orderStatus(c, made.id)).toBe('PENDING_PAYMENT')

      await callJson(c, AAL2(t.admin), ONLY, [t.vendor, false])
      expect(await first()).toBeNull()
    })
  })

  it('reaches the shop when the part is paid, then asks for the rest at the door', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      await allow(c, t)
      const made = await place(c, t, true)
      expect(made.pay_on_delivery).toBe(false)
      const o = await row(c, made.id)
      // the same sum as the one the screen shows
      expect(o).toMatchObject({ timing: 'on_delivery', up: upfrontKobo(o.total, FEE, 70) })
      expect(await orderStatus(c, made.id)).toBe('PENDING_PAYMENT')
      expect(await view(c, t, made.id)).toMatchObject({ can_pay_now: true, amount_kobo: o.up })

      await payOrder(c, AAL2(t.cust), made.id)
      expect(await orderStatus(c, made.id)).toBe('PAID')
      // paid up front is not the delivery fee, and not the whole order
      expect(await view(c, t, made.id)).toMatchObject({
        paid: false,
        fee_paid: false,
        can_pay_now: false,
      })

      for (const step of ['accept', 'start_preparing', 'mark_ready'])
        await vendorAct(c, AAL2(t.owner), made.id, step)
      const r = await mkRider(c)
      await c.query(
        `insert into public.vendor_riders (vendor_id, name, phone, email, rider_user_id, claimed_at)
         values ($1,'Test Rider','08031234567',$2,$3, now())`,
        [t.vendor, `${r.id}@example.test`, r.id],
      )
      const a = await accept(c, r.id, made.id)
      await collect(c, t.owner, r.id, made.id)
      expect(await view(c, t, made.id)).toMatchObject({ can_pay_now: false })
      await arrive(c, r.id, a.assignment_id)
      expect(await view(c, t, made.id)).toMatchObject({
        can_pay_now: true,
        amount_kobo: o.total - o.up!,
      })
      await payOrder(c, AAL2(t.cust), made.id)
      expect(await view(c, t, made.id)).toMatchObject({ paid: true })
      const flagged = await c.query(
        `select count(*)::int n from public.payment_transactions where order_id=$1 and status <> 'succeeded'`,
        [made.id],
      )
      expect(flagged.rows[0].n).toBe(0)
    })
  })

  it('never sends the shop the rider’s fee or Creed’s commission', async () => {
    await withTx(async (c) => {
      const t = await town(c, 100)
      await allow(c, t)
      const r = await mkRider(c)
      await c.query(
        `insert into public.vendor_riders (vendor_id, name, phone, email, rider_user_id, claimed_at)
         values ($1,'Test Rider','08031234567',$2,$3, now())`,
        [t.vendor, `${r.id}@example.test`, r.id],
      )
      const cipher = `v1.k1.${'A'.repeat(16)}.${'B'.repeat(40)}`
      await c.query(
        `insert into public.vendor_bank_accounts (vendor_id, bank_code, bank_name, account_name, account_cipher, account_last4, paystack_subaccount_code)
         values ($1,'058','GTBank','Shop',$2,'1111','ACCT_shopshop2')`,
        [t.vendor, cipher],
      )
      await c.query(
        `insert into public.rider_bank_accounts (rider_id, bank_name, account_name, account_cipher, account_last4, bank_code, paystack_subaccount_code)
         values ($1,'GTBank','Rider',$2,'2222','058','ACCT_rideride2')`,
        [r.id, cipher],
      )
      await setSetting(c, 'payment_split_enabled', true)
      const made = await place(c, t, true)
      await payOrder(c, AAL2(t.cust), made.id)
      for (const step of ['accept', 'start_preparing', 'mark_ready'])
        await vendorAct(c, AAL2(t.owner), made.id, step)
      const a = await accept(c, r.id, made.id)
      await collect(c, t.owner, r.id, made.id)
      await arrive(c, r.id, a.assignment_id)
      await payOrder(c, AAL2(t.cust), made.id)
      const sent = (
        await c.query(
          `select coalesce(sum(go.vendor_share_kobo),0)::int shop, coalesce(sum(go.rider_share_kobo),0)::int rider
             from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id
            where go.order_id = $1 and g.status = 'succeeded'`,
          [made.id],
        )
      ).rows[0]
      const { due } = (
        await c.query(`select vendor_due_kobo::int due from public.orders where id=$1`, [made.id])
      ).rows[0]
      expect(sent).toEqual({ shop: due - FEE, rider: FEE })
    })
  })

  it('is one payment when the shop wants all of it', async () => {
    await withTx(async (c) => {
      const t = await town(c, 100)
      await allow(c, t)
      const made = await place(c, t, true)
      const o = await row(c, made.id)
      expect(o.up).toBe(o.total - FEE)
      await payOrder(c, AAL2(t.cust), made.id)
      expect(await orderStatus(c, made.id)).toBe('PAID')
    })
  })
})
