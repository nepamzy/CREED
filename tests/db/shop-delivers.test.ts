import { createHash } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import {
  AAL2,
  addToCart,
  checkoutInput,
  createOrderAs,
  createUser,
  failure,
  payOrder,
  pool,
  setSetting,
  withTx,
  as,
} from './helpers'
import {
  callFails,
  callJson,
  mkRider,
  mkShop,
  orderStatus,
  vendorAct,
  readyToGo,
} from './rider-helpers'
import type { PoolClient } from 'pg'

afterAll(async () => {
  await pool.end()
})

const FEE = 200_000

/** A shop that delivers for ₦2,000, with `riders` riders in its team. */
async function shop(c: PoolClient, riders = 1) {
  const s = await mkShop(c)
  await c.query(`update public.vendors set delivery_by='shop', delivery_fee_kobo=$2 where id=$1`, [
    s.vendor,
    FEE,
  ])
  const team: string[] = []
  for (let i = 0; i < riders; i++) {
    const r = await mkRider(c)
    await c.query(
      `insert into public.vendor_riders (vendor_id, name, phone, email, rider_user_id, claimed_at)
       values ($1,'Test Rider','08031234567',$2,$3, now())`,
      [s.vendor, `${r.id}@example.test`, r.id],
    )
    team.push(r.id)
  }
  return { ...s, team }
}
const CIPHER = `v1.k1.${'A'.repeat(16)}.${'B'.repeat(40)}`
const bankAccounts = async (c: PoolClient, vendor: string, rider: string) => {
  await c.query(
    `insert into public.vendor_bank_accounts (vendor_id, bank_code, bank_name, account_name, account_cipher, account_last4, paystack_subaccount_code)
     values ($1,'058','GTBank','Shop',$2,'1111','ACCT_shopshop1')`,
    [vendor, CIPHER],
  )
  await c.query(
    `insert into public.rider_bank_accounts (rider_id, bank_name, account_name, account_cipher, account_last4, bank_code, paystack_subaccount_code)
     values ($1,'GTBank','Rider',$2,'2222','058','ACCT_rideride1')`,
    [rider, CIPHER],
  )
}
async function order(c: PoolClient, s: Awaited<ReturnType<typeof shop>>) {
  const cust = await createUser(c, 'cust')
  await addToCart(c, AAL2(cust), s.product, 1)
  return { cust, id: await createOrderAs(c, AAL2(cust), 'delivery', s.point) }
}
const shares = async (c: PoolClient, id: string) =>
  (
    await c.query(
      `select g.amount_kobo, o.total_kobo, o.vendor_due_kobo, go.vendor_share_kobo, go.rider_share_kobo, go.rider_id, o.assigned_rider_id
         from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id join public.orders o on o.id = go.order_id
        where o.id = $1 and g.status = 'succeeded'`,
      [id],
    )
  ).rows[0]

describe('one payment, three shares', () => {
  it('the rider gets the delivery fee, the shop its goods less commission, Creed the rest, and the shop is not owed the fee again', async () => {
    await withTx(async (c) => {
      const s = await shop(c)
      await bankAccounts(c, s.vendor, s.team[0]!)
      await setSetting(c, 'payment_split_enabled', true)
      const o = await order(c, s)
      await payOrder(c, AAL2(o.cust), o.id)
      const x = await shares(c, o.id)
      expect(Number(x.rider_share_kobo)).toBe(FEE)
      expect(Number(x.vendor_share_kobo)).toBe(Number(x.vendor_due_kobo) - FEE)
      expect(x.rider_id).toBe(s.team[0])
      expect(x.assigned_rider_id).toBe(s.team[0])
      // what is left is Creed's commission
      const left = Number(x.total_kobo) - Number(x.vendor_share_kobo) - Number(x.rider_share_kobo)
      expect(left).toBe(Math.round((150_000 * 450) / 10_000))
      await c.query(`update public.orders set status='COMPLETED' where id=$1`, [o.id])
      await c.query(`select app_private.settle_order($1)`, [o.id])
      const line = (
        await c.query(
          `select due_kobo, sent_kobo from public.order_settlement_lines where order_id=$1`,
          [o.id],
        )
      ).rows[0]
      expect(Number(line.due_kobo) - Number(line.sent_kobo)).toBe(0)
    })
  })

  it('with two riders the fee goes to the one the owner chose, and to the shop until they choose', async () => {
    await withTx(async (c) => {
      const s = await shop(c, 2)
      await bankAccounts(c, s.vendor, s.team[1]!)
      await setSetting(c, 'payment_split_enabled', true)
      const before = await order(c, s)
      await payOrder(c, AAL2(before.cust), before.id)
      expect((await shares(c, before.id)).rider_share_kobo).toBeNull()

      await as(c, AAL2(s.owner), () =>
        c.query(`select public.vendor_set_delivery_rider($1,$2)`, [s.vendor, s.team[1]]),
      )
      const after = await order(c, s)
      await payOrder(c, AAL2(after.cust), after.id)
      expect((await shares(c, after.id)).rider_id).toBe(s.team[1])
    })
  })

  it('only the owner chooses, and only somebody of their own team', async () => {
    await withTx(async (c) => {
      const s = await shop(c)
      const other = await shop(c)
      const sql = `select public.vendor_set_delivery_rider($1,$2)`
      expect((await callFails(c, AAL2(other.owner), sql, [s.vendor, s.team[0]])).code).toBe('42501')
      expect((await callFails(c, AAL2(s.owner), sql, [s.vendor, other.team[0]])).message).toContain(
        'not_your_rider',
      )
      // the sub-accounts are the server's business
      await as(c, AAL2(s.owner), async () => {
        for (const q of [
          `select public.payout_set_rider_subaccount('${s.team[0]}','ACCT_mine000001')`,
          `select public.payout_riders_without_subaccount(array['${s.vendor}']::uuid[])`,
        ])
          expect((await failure(c, q)).code).toBe('42501')
      })
    })
  })

  it('a changed bank account loses its old sub-account', async () => {
    await withTx(async (c) => {
      const s = await shop(c)
      await bankAccounts(c, s.vendor, s.team[0]!)
      await c.query(
        `update public.rider_bank_accounts set account_last4='3333' where rider_id=$1`,
        [s.team[0]],
      )
      const b = (
        await c.query(
          `select bank_code, paystack_subaccount_code from public.rider_bank_accounts where rider_id=$1`,
          [s.team[0]],
        )
      ).rows[0]
      expect(b).toEqual({ bank_code: null, paystack_subaccount_code: null })
    })
  })
})

describe('a shop that takes the order itself', () => {
  it('can sell with no rider, and finishes the delivery with the customer’s code at the door', async () => {
    await withTx(async (c) => {
      const s = await shop(c, 0)
      const o = await order(c, s)
      await payOrder(c, AAL2(o.cust), o.id)
      for (const step of ['accept', 'start_preparing', 'mark_ready'])
        await vendorAct(c, AAL2(s.owner), o.id, step)
      const stranger = await shop(c, 0)
      const go = `select public.vendor_deliver_myself($1)`
      expect((await callFails(c, AAL2(stranger.owner), go, [o.id])).code).toBe('42501')
      expect((await callFails(c, AAL2(o.cust), go, [o.id])).code).toBe('42501')
      await as(c, AAL2(s.owner), () => c.query(go, [o.id]))
      await readyToGo(c, AAL2(s.owner), o.id)
      expect(await orderStatus(c, o.id)).toBe('PICKUP_AWAITING_HANDOVER')

      const code = 'ABC123'
      await c.query(`select public.pickup_code_register($1,$2)`, [
        o.id,
        createHash('sha256').update(code).digest('hex'),
      ])
      const done = await callJson(c, AAL2(s.owner), `select public.complete_pickup_qr($1,$2) r`, [
        o.id,
        code,
      ])
      expect(done).toMatchObject({ ok: true })
      expect(await orderStatus(c, o.id)).toBe('COMPLETED')
    })
  })

  it('shows the way to the customer to the shop that is bringing it, and to nobody else', async () => {
    await withTx(async (c) => {
      const s = await shop(c, 0)
      const o = await order(c, s)
      await payOrder(c, AAL2(o.cust), o.id)
      for (const step of ['accept', 'start_preparing', 'mark_ready'])
        await vendorAct(c, AAL2(s.owner), o.id, step)
      const map = (who: string) =>
        callJson(c, AAL2(who), `select public.vendor_drop_map($1) r`, [o.id])
      const kept = async () =>
        (await c.query(`select public.trip_way($1, null, 'to_customer') r`, [o.id])).rows[0].r
      expect(await map(s.owner)).toEqual({ active: false }) // not on the way yet
      expect(await kept()).toBeNull()

      await as(c, AAL2(s.owner), () => c.query(`select public.vendor_deliver_myself($1)`, [o.id]))
      expect(await map(s.owner)).toMatchObject({
        active: true,
        destination: { label: expect.any(String) },
      })
      expect(await map(o.cust)).toEqual({ active: false })
      expect(await map((await shop(c, 0)).owner)).toEqual({ active: false })
      expect(await kept()).toMatchObject({ order_id: o.id, vehicle: null })
    })
  })

  it('lets the customer follow the shop and call it, only while it is on its way', async () => {
    await withTx(async (c) => {
      const s = await shop(c, 0)
      await c.query(`update public.vendors set contact_phone='08030000001' where id=$1`, [s.vendor])
      const o = await order(c, s)
      await payOrder(c, AAL2(o.cust), o.id)
      for (const step of ['accept', 'start_preparing', 'mark_ready'])
        await vendorAct(c, AAL2(s.owner), o.id, step)
      const see = (who: string, fn: string) =>
        callJson(c, AAL2(who), `select public.${fn}($1) r`, [o.id])
      const say = (who: string) =>
        as(c, AAL2(who), () => c.query(`select public.shop_position_save($1, 10.52, 7.44)`, [o.id]))
      expect(await see(o.cust, 'delivery_contacts')).toBeNull()
      expect(await see(o.cust, 'order_shop_tracking')).toBeNull()

      await as(c, AAL2(s.owner), () => c.query(`select public.vendor_deliver_myself($1)`, [o.id]))
      await readyToGo(c, AAL2(s.owner), o.id)
      await say(o.cust) // only the shop says where the shop is
      expect(await see(o.cust, 'order_shop_tracking')).toMatchObject({ tracking: false })
      await say(s.owner)
      expect(await see(o.cust, 'order_shop_tracking')).toMatchObject({
        tracking: true,
        rider: { lat: 10.52, lng: 7.44 },
      })
      expect(await see(o.cust, 'delivery_contacts')).toMatchObject({
        shop: { phone: '08030000001' },
        rider: null,
      })
      const nosy = await createUser(c, 'nosy')
      expect(await see(nosy, 'delivery_contacts')).toBeNull()
      expect(await see(nosy, 'order_shop_tracking')).toBeNull()

      await c.query(`update public.orders set status='COMPLETED' where id=$1`, [o.id])
      expect(await see(o.cust, 'delivery_contacts')).toBeNull()
      expect((await c.query(`select 1 from app_private.shop_on_way`)).rowCount).toBe(0)
    })
  })

  it('keeps photos of the parcel, taken and seen only by the people of the order', async () => {
    await withTx(async (c) => {
      const s = await shop(c, 0)
      const o = await order(c, s)
      await payOrder(c, AAL2(o.cust), o.id)
      for (const step of ['accept', 'start_preparing', 'mark_ready'])
        await vendorAct(c, AAL2(s.owner), o.id, step)
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(600)])
      const save = `select public.delivery_photo_save($1, $2, $3)`
      const take = (who: string, stage: string) =>
        as(c, AAL2(who), () => c.query(save, [o.id, stage, jpeg]))
      const refused = (who: string, stage: string) =>
        callFails(c, AAL2(who), save, [o.id, stage, jpeg])
      const list = (who: string) =>
        callJson(c, AAL2(who), `select public.delivery_photo_list($1) r`, [o.id])
      const nosy = await createUser(c, 'nosy')

      expect(await refused(o.cust, 'packed')).toMatchObject({ code: '42501' })
      expect(await refused(s.owner, 'handover')).toMatchObject({ code: '42501' }) // not on its way yet
      await take(s.owner, 'packed')
      await as(c, AAL2(s.owner), () => c.query(`select public.vendor_deliver_myself($1)`, [o.id]))
      await take(s.owner, 'pickup')
      await take(s.owner, 'handover')
      await callJson(c, AAL2(s.owner), `select public.delivery_call_yes($1) r`, [o.id])
      expect((await list(o.cust)).taken).toHaveLength(3)
      expect(await list(nosy)).toBeNull()
      expect(
        (
          await as(c, AAL2(nosy), () =>
            c.query(`select public.delivery_photo($1, 'packed') r`, [o.id]),
          )
        ).rows[0].r,
      ).toBeNull()

      await c.query(`update public.orders set status='COMPLETED' where id=$1`, [o.id])
      expect(await refused(s.owner, 'handover')).toMatchObject({ code: '42501' }) // the moment has passed
    })
  })

  it('offers a delivery only to a rider who can carry it', async () => {
    await withTx(async (c) => {
      const s = await shop(c, 0)
      const o = await order(c, s)
      const may = async (vehicle: string) => {
        const rider = await createUser(c, vehicle)
        await c.query(
          `insert into public.rider_profiles (user_id, status, full_name, contact_phone, vehicle_type) values ($1, 'approved', 'R', '08030000009', $2)`,
          [rider, vehicle],
        )
        await c.query(
          `insert into public.vendor_riders (vendor_id, rider_user_id, claimed_at, name, phone) values ($1, $2, now(), 'Rider', '08030000009')`,
          [s.vendor, rider],
        )
        const r = await c.query(
          `select app_private.rider_may_take($1, o) r from public.orders o where id = $2`,
          [rider, o.id],
        )
        return r.rows[0].r as boolean
      }
      const size = (v: string) =>
        c.query(`update public.products set carry_size = $2 where vendor_id = $1`, [s.vendor, v])
      await c.query(`update public.orders set distance_m = 900 where id = $1`, [o.id])
      expect([await may('on_foot'), await may('motorcycle')]).toEqual([true, true])
      await size('medium')
      expect([await may('on_foot'), await may('motorcycle')]).toEqual([false, true])
      await size('large')
      expect([await may('motorcycle'), await may('car')]).toEqual([false, true])
    })
  })

  it('remembers whether the customer chose a saved place or where they are now', async () => {
    await withTx(async (c) => {
      const s = await shop(c, 0)
      const follows = async (label: string) => {
        const cust = await createUser(c, 'cust')
        await addToCart(c, AAL2(cust), s.product, 1)
        await setSetting(c, 'ordering_open', true)
        const input = await checkoutInput(c, cust, 'delivery', s.point)
        await c.query(`update public.customer_addresses set label = $2 where id = $1`, [
          input.address,
          label,
        ])
        const made = await as(c, AAL2(cust), () =>
          c.query(`select public.create_orders($1::jsonb, $2, $3) r`, [
            input.choices,
            input.address,
            `follow-${cust}`,
          ]),
        )
        const id = made.rows[0].r.orders[0].id as string
        const to = await callJson(c, AAL2(cust), `select public.order_destination($1) r`, [id])
        return to.follow as boolean
      }
      expect(await follows('Home')).toBe(false)
      expect(await follows('Where I am now')).toBe(true)
    })
  })
})
