import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import {
  AAL2,
  addToCart,
  applyEvent,
  as,
  checkoutInput,
  createUser,
  payOrder,
  pool,
  prepare,
  setSetting,
  withTx,
} from './helpers'
import {
  accept,
  callFails,
  callJson,
  collect,
  customerCode,
  INSIDE,
  mkRider,
  mkShop,
  orderStatus,
  postFix,
  rider,
  riderScans,
  vendorAct,
} from './rider-helpers'
import type { PoolClient } from 'pg'

afterAll(async () => {
  await pool.end()
})

const FEE = 50_000
const CIPHER = `v1.k1.${'A'.repeat(16)}.${'B'.repeat(40)}`

/** A shop with one rider of its own, both with a sub-account, and an order that was placed without money. */
async function town(c: PoolClient) {
  const s = await mkShop(c)
  await c.query(`update public.vendors set delivery_by='shop', delivery_fee_kobo=$2 where id=$1`, [
    s.vendor,
    FEE,
  ])
  const r = await mkRider(c)
  await c.query(
    `insert into public.vendor_riders (vendor_id, name, phone, email, rider_user_id, claimed_at)
     values ($1,'Test Rider','08031234567',$2,$3, now())`,
    [s.vendor, `${r.id}@example.test`, r.id],
  )
  await c.query(
    `insert into public.vendor_bank_accounts (vendor_id, bank_code, bank_name, account_name, account_cipher, account_last4, paystack_subaccount_code)
     values ($1,'058','GTBank','Shop',$2,'1111','ACCT_shopshop2')`,
    [s.vendor, CIPHER],
  )
  await c.query(
    `insert into public.rider_bank_accounts (rider_id, bank_name, account_name, account_cipher, account_last4, bank_code, paystack_subaccount_code)
     values ($1,'GTBank','Rider',$2,'2222','058','ACCT_rideride2')`,
    [r.id, CIPHER],
  )
  await setSetting(c, 'payment_split_enabled', true)
  await setSetting(c, 'pay_on_delivery_enabled', true)
  await setSetting(c, 'ordering_open', true)
  const cust = await createUser(c, 'cust')
  await addToCart(c, AAL2(cust), s.product, 1)
  const input = await checkoutInput(c, cust, 'delivery', s.point)
  const made = await callJson(
    c,
    AAL2(cust),
    `select public.create_orders($1::jsonb,$2,$3,true) r`,
    [input.choices, input.address, `key-${randomUUID()}`],
  )
  return { ...s, rider: r.id, cust, order: made.orders[0].id as string }
}
type Town = Awaited<ReturnType<typeof town>>

const view = (c: PoolClient, t: Town) =>
  callJson(c, AAL2(t.cust), `select public.order_payment_view($1) r`, [t.order])
const payFails = (c: PoolClient, t: Town) =>
  callFails(c, AAL2(t.cust), `select public.payment_prepare($1) r`, [t.order])
async function collected(c: PoolClient, t: Town) {
  for (const step of ['accept', 'start_preparing', 'mark_ready'])
    await vendorAct(c, AAL2(t.owner), t.order, step)
  const a = await accept(c, t.rider, t.order)
  await collect(c, t.owner, t.rider, t.order)
  return a
}
async function arrive(c: PoolClient, t: Town, assignment: string) {
  await callJson(c, rider(t.rider), `select public.rider_start_route($1) r`, [assignment])
  await postFix(c, t.rider, INSIDE)
}
const shares = async (c: PoolClient, t: Town) =>
  (
    await c.query(
      `select g.items_kobo::int as paid, go.vendor_share_kobo::int as shop, go.rider_share_kobo::int as rider
         from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id
        where go.order_id = $1 and g.status = 'succeeded' order by g.amount_kobo`,
      [t.order],
    )
  ).rows
const money = async (c: PoolClient, t: Town) =>
  (
    await c.query(
      `select total_kobo::int as total, vendor_due_kobo::int as due from public.orders where id=$1`,
      [t.order],
    )
  ).rows[0]
const notices = async (c: PoolClient, user: string) =>
  (await c.query(`select title from public.notifications where user_id=$1`, [user])).rows.map(
    (r) => r.title as string,
  )

describe('an order placed without money', () => {
  it('asks for the delivery fee when the rider has the parcel, and for the goods at the door', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      // nothing to pay yet, and nothing can be started
      expect(await view(c, t)).toMatchObject({ can_pay_now: false, paid: false })
      expect((await payFails(c, t)).message).toContain('order_not_payable')

      const a = await collected(c, t)
      expect(await view(c, t)).toMatchObject({
        can_pay_now: true,
        amount_kobo: FEE,
        fee_paid: false,
      })
      expect(await notices(c, t.cust)).toContain('Your delivery is with the rider')
      expect(await notices(c, t.rider)).toContain('You have the parcel')

      await payOrder(c, AAL2(t.cust), t.order)
      expect(await view(c, t)).toMatchObject({ fee_paid: true, paid: false, can_pay_now: false })
      expect(await notices(c, t.rider)).toContain('Delivery fee paid')
      // the fee was the rider's, all of it
      expect(await shares(c, t)).toEqual([{ paid: FEE, shop: 0, rider: FEE }])

      await arrive(c, t, a.assignment_id)
      const { total, due } = await money(c, t)
      expect(await view(c, t)).toMatchObject({ can_pay_now: true, amount_kobo: total - FEE })
      // no handover on the fee alone
      const code = await customerCode(c, t.cust, t.order)
      expect(
        (
          await callFails(c, rider(t.rider), `select public.rider_qr_scan($1,$2) r`, [
            t.order,
            code.token,
          ])
        ).message,
      ).toContain('payment_due')

      await payOrder(c, AAL2(t.cust), t.order)
      expect(await view(c, t)).toMatchObject({ paid: true, can_pay_now: false })
      expect(await shares(c, t)).toEqual([
        { paid: FEE, shop: 0, rider: FEE },
        { paid: total - FEE, shop: due - FEE, rider: null },
      ])
      expect((await riderScans(c, t.rider, t.order, code.token)).ok).toBe(true)
      expect(await orderStatus(c, t.order)).toBe('COMPLETED')
      // the shop is owed nothing more, and the books saw no double payment
      const line = (
        await c.query(
          `select due_kobo - sent_kobo as rest from public.order_settlement_lines where order_id=$1`,
          [t.order],
        )
      ).rows[0]
      expect(Number(line.rest)).toBe(0)
      expect(
        (await c.query(`select 1 from public.reconciliation_flags where order_id=$1`, [t.order]))
          .rowCount,
      ).toBe(0)
    })
  })

  it('keeps the trip locked and the place untold until the fee is in', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      const a = await collected(c, t)
      const go = `select public.rider_start_route($1)`
      const jobs = `select public.my_assignments() r`
      const map = `select public.rider_job_map($1) r`
      expect((await callFails(c, rider(t.rider), go, [a.assignment_id])).message).toContain(
        'fee_not_paid',
      )
      const [locked] = await callJson(c, rider(t.rider), jobs)
      expect(locked).toMatchObject({ fee_due: true, dest_lat: null, street: null, spot: null })
      expect((await callJson(c, rider(t.rider), map, [a.assignment_id])).destination).toBeNull()
      // the rider can still call
      const who = await callJson(c, rider(t.rider), `select public.rider_customer_contact($1) r`, [
        a.assignment_id,
      ])
      expect(who.name).toBeTruthy()

      await payOrder(c, AAL2(t.cust), t.order)
      const [open] = await callJson(c, rider(t.rider), jobs)
      expect(open.fee_due).toBe(false)
      expect(open.dest_lat).not.toBeNull()
      expect((await callJson(c, rider(t.rider), map, [a.assignment_id])).destination).not.toBeNull()
      await arrive(c, t, a.assignment_id)
      expect(await orderStatus(c, t.order)).toBe('ARRIVAL_DETECTED')
    })
  })

  it('tells a shop that brings it itself the place only after the fee', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      for (const step of ['accept', 'start_preparing', 'mark_ready'])
        await vendorAct(c, AAL2(t.owner), t.order, step)
      await as(c, AAL2(t.owner), () =>
        c.query(`select public.vendor_deliver_myself($1)`, [t.order]),
      )
      const where = () =>
        callJson(c, AAL2(t.owner), `select public.order_destination($1) r`, [t.order])
      expect(await where()).toMatchObject({ fee_due: true, lat: null, street: null, spot: null })
      // the customer sees their own place all along
      const own = await callJson(c, AAL2(t.cust), `select public.order_destination($1) r`, [
        t.order,
      ])
      expect(own.lat).not.toBeNull()
      await payOrder(c, AAL2(t.cust), t.order)
      const now = await where()
      expect(now.fee_due).toBe(false)
      expect(now.lat).not.toBeNull()
    })
  })

  it('flags a delivery fee that is paid twice', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      await collected(c, t)
      const [one, two] = [
        await prepare(c, AAL2(t.cust), t.order),
        await prepare(c, AAL2(t.cust), t.order),
      ]
      expect(await applyEvent(c, 'twice-1', 'charge.success', one.reference, one.amount_kobo)).toBe(
        'paid',
      )
      expect(await applyEvent(c, 'twice-2', 'charge.success', two.reference, two.amount_kobo)).toBe(
        'duplicate_payment',
      )
    })
  })

  it('gives the fee back when the order is stopped after it was paid', async () => {
    await withTx(async (c) => {
      const t = await town(c)
      await collected(c, t)
      await payOrder(c, AAL2(t.cust), t.order)
      await c.query(`update public.orders set status='CANCELLED' where id=$1`, [t.order])
      await c.query(
        `insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason) values ($1,'EN_ROUTE','CANCELLED',null,'staff_cancelled: test')`,
        [t.order],
      )
      await as(c, null, async () => undefined)
      await c.query(`set local role service_role`)
      const r = (await c.query(`select public.refund_auto_start($1,'paystack_test') r`, [t.order]))
        .rows[0].r
      await c.query(`reset role`)
      expect(r.amount_kobo).toBe(FEE)
    })
  })
})
