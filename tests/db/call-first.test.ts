import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { AAL2, createUser, pool, withTx } from './helpers'
import {
  accept,
  callFails,
  callJson,
  deliveryOrder,
  mkRider,
  orderStatus,
  photos,
  rider,
} from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

const YES = `select public.delivery_call_yes($1) r`
const NO = `select public.delivery_call_no($1) r`
const STEPS = `select public.delivery_steps($1) r`
const ISSUE = `select public.vendor_issue_pickup_token($1) r`
const SCAN = `select public.rider_confirm_pickup($1) r`

async function taken(c: PoolClient) {
  const o = await deliveryOrder(c)
  const r = await mkRider(c)
  const a = await accept(c, r.id, o.order)
  return { ...o, r, a }
}

describe('the call before going', () => {
  it('has to be a yes, and the parcel photographed, before the parcel leaves the shop', async () => {
    await withTx(async (c) => {
      const x = await taken(c)
      const { token } = await callJson(c, AAL2(x.owner), ISSUE, [x.order])
      const leave = () => callFails(c, rider(x.r.id), SCAN, [token])
      expect((await leave()).message).toContain('call_first')
      await callJson(c, rider(x.r.id), YES, [x.order])
      expect((await leave()).message).toContain('photo_packed_first')
      await photos(c, x.order, 'packed')
      expect((await callJson(c, rider(x.r.id), SCAN, [token])).ok).toBe(true)
      expect(await orderStatus(c, x.order)).toBe('PICKED_UP_BY_RIDER')
    })
  })

  it('is made by the one who is bringing it, and by nobody else', async () => {
    await withTx(async (c) => {
      const x = await taken(c)
      const nosy = await createUser(c, 'nosy')
      const other = await mkRider(c)
      for (const who of [AAL2(x.cust), AAL2(x.owner), rider(other.id), AAL2(nosy)])
        for (const sql of [YES, NO])
          expect((await callFails(c, who, sql, [x.order])).code).toBe('42501')
      expect(await callJson(c, AAL2(nosy), STEPS, [x.order])).toBeNull()
      expect(await callJson(c, rider(x.r.id), STEPS, [x.order])).toMatchObject({
        caller: 'rider',
        called: false,
      })
    })
  })

  it('a no cancels the order, frees the rider and tells the shop and the customer', async () => {
    await withTx(async (c) => {
      const x = await taken(c)
      await callJson(c, rider(x.r.id), NO, [x.order])
      expect(await orderStatus(c, x.order)).toBe('CANCELLED')
      const trip = await c.query(
        `select status from public.delivery_assignments where order_id=$1`,
        [x.order],
      )
      expect(trip.rows[0].status).toBe('released')
      for (const user of [x.cust, x.owner]) {
        const told = await c.query(
          `select 1 from public.notifications where user_id=$1 and title like '%cancelled%'`,
          [user],
        )
        expect(told.rowCount).toBe(1)
      }
      // this one had been paid, so the team is told to send it back
      const flag = await c.query(`select 1 from public.reconciliation_flags where order_id=$1`, [
        x.order,
      ])
      expect(flag.rowCount).toBe(1)
    })
  })

  it('cannot be taken back once the customer has said yes', async () => {
    await withTx(async (c) => {
      const x = await taken(c)
      await callJson(c, rider(x.r.id), YES, [x.order])
      expect((await callFails(c, rider(x.r.id), NO, [x.order])).message).toContain('already_called')
    })
  })

  it('is made again by a rider who takes the order over', async () => {
    await withTx(async (c) => {
      const x = await taken(c)
      await callJson(c, rider(x.r.id), YES, [x.order])
      await callJson(c, rider(x.r.id), `select public.rider_give_back($1, 'other') r`, [
        x.a.assignment_id,
      ])
      const next = await mkRider(c)
      await accept(c, next.id, x.order)
      expect(await callJson(c, rider(next.id), STEPS, [x.order])).toMatchObject({ called: false })
    })
  })
})
