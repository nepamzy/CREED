import { afterAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  addToCart,
  areaId,
  createUser,
  fixPricing,
  giveRole,
  mkAddress,
  mkProduct,
  mkVendor,
  pool,
  setSetting,
  withTx,
  type Principal,
} from './helpers'
import {
  accept,
  callFails,
  callJson,
  completeDelivery,
  deliveryOrder,
  journeyToArrival,
  mkRider,
  orderStatus,
  proofBegin,
  rider,
} from './rider-helpers'
import { letters } from '../random'

afterAll(async () => {
  await pool.end()
})

/** Money leaving Creed and orders stopped or finished by hand: who may do it, with what reason, and never more than is owed. */

async function team(c: PoolClient) {
  const one = async (role: string) => {
    const id = await createUser(c, role)
    await giveRole(c, id, role)
    return id
  }
  return {
    admin: await one('platform_admin'),
    finance: await one('finance_admin'),
    support: await one('support_agent'),
    stranger: await createUser(c, 'stranger'),
  }
}
const refused = async (c: PoolClient, who: Principal[], sql: string, params: unknown[]) => {
  for (const p of who)
    expect((await callFails(c, p, sql, params)).code, `${sql} ${JSON.stringify(p)}`).toBe(
      PRIV_DENIED,
    )
}
const num = async (c: PoolClient, sql: string, params: unknown[]) =>
  Number((await c.query(sql, params)).rows[0].n)
/** A delivery that has been signed for: the rider earned N400, the shop N1,500 less 4.5%. */
async function delivered(c: PoolClient) {
  const x = await journeyToArrival(c)
  const { token } = await proofBegin(c, AAL2(x.cust), x.order)
  await completeDelivery(c, AAL2(x.cust), x.order, token)
  return x
}

describe('paying riders', () => {
  it('finance and administrators only, never more than is owed; the rider is told and sees every payment', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const x = await delivered(c)
      const PAY = `select public.admin_pay_rider($1,$2,$3) r`
      const owed = () => num(c, `select app_private.rider_balance($1) n`, [x.r.id])
      expect(await owed()).toBe(40000)
      await refused(
        c,
        [AAL2(t.support), AAL2(t.stranger), AAL2(x.r.id), AAL2(x.owner), AAL1(t.finance), null],
        PAY,
        [x.r.id, 1000, 'x'],
      )
      for (const amount of [0, -100, 40001, null])
        expect((await callFails(c, AAL2(t.finance), PAY, [x.r.id, amount, null])).message).toMatch(
          /amount_over_balance/,
        )
      await callJson(c, AAL2(t.finance), PAY, [x.r.id, 15000, 'By transfer'])
      await callJson(c, AAL2(t.admin), PAY, [x.r.id, 25000, null])
      expect(await owed()).toBe(0)
      expect((await callFails(c, AAL2(t.admin), PAY, [x.r.id, 1, null])).message).toMatch(
        /amount_over_balance/,
      )
      const mine = await callJson(c, rider(x.r.id), `select public.my_rider_pay() r`)
      expect(mine).toMatchObject({ balance_kobo: 0, total_kobo: 40000, deliveries: 1 })
      expect(mine.payments.map((p: { amount_kobo: number }) => p.amount_kobo).sort()).toEqual([
        15000, 25000,
      ])
      const row = (
        (await c.query(`select * from app_private.rider_balances()`)).rows as { rider_id: string }[]
      ).find((r) => r.rider_id === x.r.id)
      expect(row).toMatchObject({ balance_kobo: '0', paid_kobo: '40000', deliveries: '1' })
      const waiting = await callJson(c, AAL2(t.finance), `select public.admin_rider_pay() r`)
      // who has everything is not on the list of people to pay
      expect(waiting.rows.map((r: { rider_id: string }) => r.rider_id)).not.toContain(x.r.id)
      await refused(c, [AAL2(t.support), AAL2(x.r.id)], `select public.admin_rider_pay()`, [])
    })
  })

  it('a bonus or a correction needs a reason and shows on the rider’s own page', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const r = await mkRider(c)
      const ADJUST = `select public.admin_adjust_rider_pay($1,$2,$3) r`
      await refused(c, [AAL2(t.support), AAL2(r.id), null], ADJUST, [r.id, 5000, 'Rain bonus'])
      for (const [amount, note, message] of [
        [0, 'Rain bonus', /invalid_amount/],
        [10000001, 'Rain bonus', /invalid_amount/],
        [5000, 'hm', /a reason is required/],
      ] as const)
        expect((await callFails(c, AAL2(t.finance), ADJUST, [r.id, amount, note])).message).toMatch(
          message,
        )
      await callJson(c, AAL2(t.finance), ADJUST, [r.id, 5000, 'Rain bonus'])
      await callJson(c, AAL2(t.finance), ADJUST, [r.id, -2000, 'Counted twice'])
      const mine = await callJson(c, rider(r.id), `select public.my_rider_pay() r`)
      expect(mine.balance_kobo).toBe(3000)
      expect(
        mine.earnings.map((e: { kind: string; note: string }) => [e.kind, e.note]).sort(),
      ).toEqual([
        ['bonus', 'Rain bonus'],
        ['correction', 'Counted twice'],
      ])
    })
  })

  it('a rider taken out of the pool sees no more orders of Creed', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const r = await mkRider(c)
      const x = await deliveryOrder(c)
      const POOL = `select public.admin_set_rider_pool($1,$2) r`
      const offers = async () =>
        (
          (await callJson(c, rider(r.id), `select public.list_delivery_offers() r`)) as {
            order_id: string
          }[]
        ).map((o) => o.order_id)
      expect(await offers()).toContain(x.order)
      await refused(c, [AAL2(t.support), AAL2(t.finance), AAL2(r.id)], POOL, [r.id, false])
      await callJson(c, AAL2(t.admin), POOL, [r.id, false])
      expect(await offers()).toEqual([])
      expect(
        (await callFails(c, rider(r.id), `select public.rider_accept_order($1)`, [x.order]))
          .message,
      ).toMatch(/order_unavailable/)
      await callJson(c, AAL2(t.admin), POOL, [r.id, true])
      expect(await offers()).toContain(x.order)
    })
  })
})

describe('paying shops, and what Creed keeps', () => {
  it('finance and administrators pay what is owed, in parts if they like', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const x = await delivered(c)
      const PAY = `select public.admin_pay_shop($1,$2,$3) r`
      const due = 150000 - 6750
      const owed = () => num(c, `select app_private.shop_balance($1) n`, [x.vendor])
      expect(await owed()).toBe(due)
      await refused(c, [AAL2(t.support), AAL2(x.owner), AAL2(t.stranger), null], PAY, [
        x.vendor,
        1000,
        'x',
      ])
      for (const amount of [0, due + 1, null])
        expect(
          (await callFails(c, AAL2(t.finance), PAY, [x.vendor, amount, null])).message,
        ).toMatch(/amount_over_balance/)
      await callJson(c, AAL2(t.finance), PAY, [x.vendor, 100000, 'First part'])
      expect(await owed()).toBe(due - 100000)
      const row = (
        (
          await callJson(
            c,
            AAL2(t.admin),
            `select public.admin_shop_pay((select name from public.vendors where id = $1)) r`,
            [x.vendor],
          )
        ).rows as { vendor_id: string }[]
      ).find((r) => r.vendor_id === x.vendor)
      expect(row).toMatchObject({ balance_kobo: due - 100000, paid_kobo: 100000, orders: 1 })
      await refused(c, [AAL2(t.support), AAL2(x.owner)], `select public.admin_shop_pay()`, [])
      const told = await c.query(`select body from public.notifications where user_id=$1`, [
        x.owner,
      ])
      expect(told.rows.map((r) => r.body)).toContain('Creed sent your shop ₦1,000.')
    })
  })

  it('a shop can have a commission of its own; orders already placed keep theirs', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const x = await deliveryOrder(c, { ready: false })
      const SET = `select public.admin_set_vendor_commission($1,$2,$3) r`
      await refused(c, [AAL2(t.finance), AAL2(t.support), AAL2(x.owner)], SET, [
        x.vendor,
        200,
        'First month cheaper',
      ])
      expect(
        (await callFails(c, AAL2(t.admin), SET, [x.vendor, 3001, 'Too much'])).message,
      ).toMatch(/invalid_commission/)
      expect((await callFails(c, AAL2(t.admin), SET, [x.vendor, 200, 'x'])).message).toMatch(
        /a reason is required/,
      )
      const rate = () => num(c, `select app_private.commission_rate($1) n`, [x.vendor])
      expect(await rate()).toBe(450)
      await callJson(c, AAL2(t.admin), SET, [x.vendor, 200, 'First month cheaper'])
      expect(await rate()).toBe(200)
      expect(
        await num(c, `select commission_bps n from public.orders where id=$1`, [x.order]),
      ).toBe(450)
      await callJson(c, AAL2(t.admin), SET, [x.vendor, null, 'Back to normal'])
      expect(await rate()).toBe(450)
    })
  })

  it('an administrator can open the bank details of a shop again, with a reason, on the record', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const owner = await createUser(c, 'owner')
      const v = await mkVendor(c, { owner })
      await callJson(
        c,
        AAL2(owner),
        `select public.vendor_save_bank($1,'057','Zenith Bank',$2,'6789','Ada Stores') r`,
        [v.id, `v1.k1.${'A'.repeat(16)}.${'B'.repeat(24)}`],
      )
      const UNLOCK = `select public.admin_unlock_vendor_bank($1,$2) r`
      await refused(c, [AAL2(t.finance), AAL2(t.support), AAL2(owner)], UNLOCK, [
        v.id,
        'They lost the account',
      ])
      expect((await callFails(c, AAL2(t.admin), UNLOCK, [v.id, 'x'])).message).toMatch(
        /reason_required/,
      )
      await callJson(c, AAL2(t.admin), UNLOCK, [v.id, 'They lost the account'])
      expect(await callJson(c, AAL2(owner), `select public.my_vendor_bank($1) r`, [v.id])).toEqual({
        set: false,
      })
      expect(
        await num(
          c,
          `select count(*) n from public.audit_events where action='vendor.bank_unlocked' and entity_id=$1`,
          [v.id],
        ),
      ).toBe(1)
    })
  })
})

describe('orders stopped or finished by the team', () => {
  const STOP = `select public.staff_cancel_order($1,$2) r`
  const FINISH = `select public.staff_finish_order($1,$2) r`

  it('stopping works until the parcel leaves the shop; the items go back on the shelf and the rider is free', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const x = await deliveryOrder(c)
      const r = await mkRider(c)
      await accept(c, r.id, x.order)
      const stock = () =>
        num(c, `select stock_quantity n from public.products where id=$1`, [x.product])
      const before = await stock()
      await refused(
        c,
        [AAL2(t.finance), AAL2(x.owner), AAL2(x.cust), AAL2(r.id), AAL1(t.support), null],
        STOP,
        [x.order, 'The shop has closed'],
      )
      expect((await callFails(c, AAL2(t.support), STOP, [x.order, 'x'])).message).toMatch(
        /reason_required/,
      )
      const out = await callJson(c, AAL2(t.support), STOP, [x.order, 'The shop has closed'])
      expect(Number(out.received_kobo)).toBeGreaterThanOrEqual(200000) // what now has to go back
      expect(await orderStatus(c, x.order)).toBe('CANCELLED')
      expect(await stock()).toBe(before + 1)
      expect(
        (
          await c.query(
            `select status from public.delivery_assignments where order_id=$1 and rider_id=$2`,
            [x.order, r.id],
          )
        ).rows,
      ).toEqual([{ status: 'released' }])
      const titles = (
        await c.query(`select title from public.notifications where user_id = any($1::uuid[])`, [
          [r.id, x.cust, x.owner],
        ])
      ).rows.map((n) => n.title as string)
      expect(titles).toContain('Delivery cancelled')
      expect(
        (await callFails(c, AAL2(t.support), STOP, [x.order, 'Once more please'])).message,
      ).toMatch(/too_late_to_cancel/)
    })
  })

  it('once the rider has the parcel it is too late to stop, but an administrator can finish it', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const x = await journeyToArrival(c)
      expect(
        (await callFails(c, AAL2(t.admin), STOP, [x.order, 'The shop has closed'])).message,
      ).toMatch(/too_late_to_cancel/)
      await refused(c, [AAL2(t.support), AAL2(t.finance), AAL2(x.r.id), AAL2(x.owner)], FINISH, [
        x.order,
        'The neighbour took it',
      ])
      expect((await callFails(c, AAL2(t.admin), FINISH, [x.order, ' x '])).message).toMatch(
        /reason_required/,
      )
      await callJson(c, AAL2(t.admin), FINISH, [x.order, 'The neighbour took it'])
      expect(await orderStatus(c, x.order)).toBe('COMPLETED')
      expect(await num(c, `select app_private.rider_balance($1) n`, [x.r.id])).toBe(40000)
      expect(await num(c, `select app_private.shop_balance($1) n`, [x.vendor])).toBe(143250)
      expect(
        (await callFails(c, AAL2(t.admin), FINISH, [x.order, 'Once more please'])).message,
      ).toMatch(/invalid_transition/)
    })
  })

  it('an order to be paid at the door cannot be finished before it is paid, by anybody', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      await fixPricing(c, { delivery: 50000 })
      await setSetting(c, 'ordering_open', true)
      await setSetting(c, 'pay_on_delivery_enabled', true)
      const v = await mkVendor(c, { owner: await createUser(c, 'owner'), category: 'clothing' })
      const cust = await createUser(c, 'cust')
      await mkRider(c)
      await addToCart(c, AAL2(cust), await mkProduct(c, v.id, { price: 200000 }), 1)
      const order = (
        await callJson(c, AAL2(cust), `select public.create_orders($1::jsonb, $2, $3, true) r`, [
          JSON.stringify({ [v.id]: 'delivery' }),
          await mkAddress(c, cust),
          `door-${randomUUID()}`,
        ])
      ).orders[0] as { id: string; pay_on_delivery: boolean }
      expect(order.pay_on_delivery).toBe(true)
      await c.query(`update public.orders set status='EN_ROUTE' where id=$1`, [order.id])
      expect(
        (await callFails(c, AAL2(t.admin), FINISH, [order.id, 'The neighbour took it'])).message,
      ).toMatch(/payment_due/)
      expect(await orderStatus(c, order.id)).toBe('EN_ROUTE')
    })
  })
})

describe('places', () => {
  const SAVE = `select public.area_save($1,$2,$3,$4,$5,$6,$7) r`

  it('only administrators add or move an area; it has to be in Nigeria; a name is used once per zone', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const name = `Ungwan ${letters(6)}`
      const ok = [null, name, 'Kaduna North', 10.55, 7.44, true, 5]
      await refused(c, [AAL2(t.support), AAL2(t.finance), AAL2(t.stranger), null], SAVE, ok)
      for (const [args, message] of [
        [[null, 'X', 'Kaduna North', 10.55, 7.44, true, 5], /invalid_name/],
        [[null, name, '', 10.55, 7.44, true, 5], /invalid_zone/],
        [[null, name, 'Kaduna North', 7.44, 55, true, 5], /invalid_coordinates/],
        [[null, name, 'Kaduna North', null, 7.44, true, 5], /invalid_coordinates/],
        [[randomUUID(), name, 'Kaduna North', 10.55, 7.44, true, 5], /unknown area/],
      ] as const)
        expect((await callFails(c, AAL2(t.admin), SAVE, [...args])).message).toMatch(message)
      const id = await callJson(c, AAL2(t.admin), SAVE, ok)
      expect((await callFails(c, AAL2(t.admin), SAVE, ok)).message).toMatch(/area_exists/)
      const shown = async () =>
        ((await callJson(c, null, `select public.list_areas() r`)) as { id: string }[]).some(
          (a) => a.id === id,
        )
      expect(await shown()).toBe(true)
      await callJson(c, AAL2(t.admin), SAVE, [id, name, 'Kaduna North', 10.55, 7.44, false, 5])
      expect(await shown()).toBe(false) // switched off: nobody can pick it any more
    })
  })

  it('a whole list can be pasted: new ones are added, known ones moved, bad lines named', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const IMPORT = `select public.areas_import($1::jsonb) r`
      const name = `Ungwan ${letters(6)}`
      const centre = (
        await c.query(`select name, zone from public.areas where id=$1`, [await areaId(c)])
      ).rows[0]
      const list = JSON.stringify([
        { name, zone: 'Kaduna South', lat: 10.4, lng: 7.4 },
        { name: centre.name.toUpperCase(), zone: centre.zone, lat: 10.51, lng: 7.42 },
        { name: 'No place', zone: 'Kaduna South', lat: 'north', lng: 7.4 },
        { name: 'Swapped', zone: 'Kaduna South', lat: 7.4, lng: 55 },
      ])
      await refused(c, [AAL2(t.support), AAL2(t.stranger)], IMPORT, [list])
      expect((await callFails(c, AAL2(t.admin), IMPORT, ['{}'])).message).toMatch(/invalid_list/)
      expect(await callJson(c, AAL2(t.admin), IMPORT, [list])).toEqual({
        added: 1,
        moved: 1,
        skipped: [3, 4],
      })
      expect(
        (
          await c.query(`select lat, lng, is_approximate from public.areas where id=$1`, [
            await areaId(c),
          ])
        ).rows[0],
      ).toEqual({ lat: 10.51, lng: 7.42, is_approximate: false })
    })
  })

  it('pickup spots can be pasted for one area: added, moved, and every line that cannot be right is named', async () => {
    await withTx(async (c) => {
      const t = await team(c)
      const area = await areaId(c)
      const at = (await c.query(`select lat, lng from public.areas where id=$1`, [area])).rows[0]
      const gate = `Gate ${letters(6)}`
      const IMPORT = `select public.spots_import($1, $2::jsonb) r`
      const list = JSON.stringify([
        { name: gate, lat: at.lat, lng: at.lng },
        { name: 'Porter’s lodge', how: 'Ask for the porter', lat: at.lat + 0.01, lng: at.lng },
        { name: gate.toUpperCase(), lat: at.lat, lng: at.lng },
        { name: 'Another town', lat: at.lat + 0.5, lng: at.lng },
        { name: 'No place', lat: 'north', lng: at.lng },
        { name: 'ab', lat: at.lat, lng: at.lng },
      ])
      await refused(c, [AAL2(t.support), AAL2(t.stranger), AAL1(t.admin), null], IMPORT, [
        area,
        list,
      ])
      for (const bad of ['{}', '[]', 'null'])
        expect((await callFails(c, AAL2(t.admin), IMPORT, [area, bad])).message).toMatch(
          /invalid_list/,
        )
      expect((await callFails(c, AAL2(t.admin), IMPORT, [t.admin, list])).message).toMatch(
        /unknown area/,
      )
      expect(await callJson(c, AAL2(t.admin), IMPORT, [area, list])).toEqual({
        added: 2,
        moved: 0,
        skipped: [5, 6],
        twice: [3],
        far: [4],
      })
      const again = JSON.stringify([{ name: gate.toLowerCase(), lat: at.lat + 0.002, lng: at.lng }])
      expect(await callJson(c, AAL2(t.admin), IMPORT, [area, again])).toMatchObject({
        added: 0,
        moved: 1,
      })
      const rows = (
        await c.query(
          `select label, lat, instructions, is_active, is_synthetic, geofence_radius_m from public.approved_delivery_points
            where area_id = $1 and label in ($2, 'Porter’s lodge') order by sort_order`,
          [area, gate],
        )
      ).rows
      expect(rows).toEqual([
        {
          label: gate,
          lat: at.lat + 0.002,
          instructions: null,
          is_active: true,
          is_synthetic: false,
          geofence_radius_m: 60,
        },
        expect.objectContaining({ label: 'Porter’s lodge', instructions: 'Ask for the porter' }),
      ])
    })
  })
})
