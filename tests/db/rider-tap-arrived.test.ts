import { afterAll, describe, expect, it } from 'vitest'
import { AAL2, pool } from './helpers'
import {
  accept,
  callFails,
  callJson,
  collect,
  customerCode,
  deliveryOrder,
  isoTx,
  mkRider,
  orderStatus,
  rider,
} from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

describe('rider taps "I have arrived"', () => {
  it('moves an en-route delivery to arrival, records how, lets only that rider do it, and cannot be repeated or skipped ahead', async () => {
    await isoTx(async (c) => {
      const y = await deliveryOrder(c)
      const r = await mkRider(c)
      const other = await mkRider(c)
      const a = await accept(c, r.id, y.order)

      // not yet on the way: the tap is refused
      expect(
        (await callFails(c, rider(r.id), `select public.rider_tap_arrived($1)`, [a.assignment_id]))
          .message,
      ).toMatch(/invalid_transition/)

      await collect(c, y.owner, r.id, y.order)
      await callJson(c, rider(r.id), `select public.rider_start_route($1) r`, [a.assignment_id])

      // another rider, and the customer, cannot mark it
      expect(
        (
          await callFails(c, rider(other.id), `select public.rider_tap_arrived($1)`, [
            a.assignment_id,
          ])
        ).message,
      ).toMatch(/forbidden/)
      expect(
        (await callFails(c, AAL2(y.cust), `select public.rider_tap_arrived($1)`, [a.assignment_id]))
          .message,
      ).toBeTruthy()
      // and the customer still cannot open their code for the handover
      expect(
        (await callFails(c, AAL2(y.cust), `select public.customer_qr_open($1)`, [y.order])).message,
      ).toMatch(/invalid_transition/)

      // the rider taps: arrival is recorded as a tap, the order moves, the hand-over can begin
      const first = (await callJson(c, rider(r.id), `select public.rider_tap_arrived($1) r`, [
        a.assignment_id,
      ])) as { ok: boolean; already: boolean }
      expect(first).toMatchObject({ ok: true, already: false })
      expect(await orderStatus(c, y.order)).toBe('ARRIVAL_DETECTED')
      const row = (
        await c.query(
          `select arrival_source, arrival_detected_at from public.delivery_assignments where id=$1`,
          [a.assignment_id],
        )
      ).rows[0]
      expect(row.arrival_source).toBe('rider_tap')
      expect(row.arrival_detected_at).not.toBeNull()
      await customerCode(c, y.cust, y.order)

      // a second tap changes nothing
      const again = (await callJson(c, rider(r.id), `select public.rider_tap_arrived($1) r`, [
        a.assignment_id,
      ])) as { already: boolean }
      expect(again.already).toBe(true)
      expect(
        (
          await c.query(`select arrival_source from public.delivery_assignments where id=$1`, [
            a.assignment_id,
          ])
        ).rows[0].arrival_source,
      ).toBe('rider_tap')
    })
  })
})
