import { afterAll, describe, expect, it } from 'vitest'
import { pool, withTx } from './helpers'

afterAll(async () => {
  await pool.end()
})

describe('phone numbers', () => {
  it('gives a customer no shop’s number, and a shop the customer’s only when setting off', () =>
    withTx(async (c) => {
      const body = async (name: string) =>
        (await c.query(`select pg_get_functiondef($1::regproc) d`, [name])).rows[0].d as string
      expect(await body('public.delivery_contacts')).toContain(
        `return jsonb_build_object('rider', v_rider);`,
      )
      expect(await body('public.order_destination')).toContain(
        `not v_shop or o.status = 'PICKUP_AWAITING_HANDOVER'`,
      )
    }))
})
