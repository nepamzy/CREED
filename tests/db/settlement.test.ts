import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  as,
  createUser,
  failure,
  pool,
  setSetting,
  svc,
  withTx,
} from './helpers'
import {
  callFails,
  callJson,
  paidOrder,
  refunded,
  sendBack,
  staff,
  type Piece,
} from './refund-helpers'

afterAll(async () => {
  await pool.end()
})

/**
 * How a shop's money is worked out: the customer pays no platform fee; Creed takes its commission from the goods (after the
 * shop's own discount, never from delivery), in whole kobo rounded half up. The rate is written on the order when it is placed.
 * The tests use 4.5%; paidOrder() has three lines: 100000 + 150000 + 50000 = 300000 kobo.
 */
const complete = async (c: PoolClient, order: string) => {
  await c.query(
    `select app_private.step_order($1, 'PICKUP_AWAITING_HANDOVER', 'COMPLETED', null, 'test_completed')`,
    [order],
  )
}
/** A paid order that has NOT completed yet (so no settlement line exists). */
const openOrder = (c: PoolClient) => paidOrder(c, { status: 'PICKUP_AWAITING_HANDOVER' })
const line = async (c: PoolClient, order: string) =>
  (await c.query(`select * from public.order_settlement_lines where order_id=$1`, [order])).rows[0]
const adjustments = async (c: PoolClient, order: string) =>
  (
    await c.query(
      `select * from public.order_settlement_adjustments where order_id=$1 order by id`,
      [order],
    )
  ).rows
const refundSucceeded = (c: PoolClient, o: { order: string }, items: Piece[] | null) =>
  refunded(c, o.order, { items })

describe('the customer pays no platform fee', () => {
  it('a new order has platform_fee_kobo 0 and total = items + delivery - discount', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      const row = (
        await c.query(
          `select items_total_kobo, delivery_fee_kobo, platform_fee_kobo, discount_kobo, total_kobo from public.orders where id=$1`,
          [o.order],
        )
      ).rows[0]
      expect(row).toEqual({
        items_total_kobo: '300000',
        delivery_fee_kobo: '0',
        platform_fee_kobo: '0',
        discount_kobo: '0',
        total_kobo: '300000',
      })
    })
  })
})

describe('settlement line: created once, when the order completes', () => {
  it('records the goods, the rate, the commission and what the shop is owed; delivery is excluded', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      expect(await line(c, o.order)).toBeUndefined() // paid is not completed
      await complete(c, o.order)
      const l = await line(c, o.order)
      expect(l).toMatchObject({
        vendor_id: o.vendor,
        base_kobo: '300000',
        commission_bps: 450,
        commission_kobo: '13500',
        due_kobo: '286500',
        sent_kobo: '0',
        delivery_fee_kobo: '0',
      })
    })
  })

  it('a second completion record never creates a second line', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      await complete(c, o.order)
      await c.query(
        `insert into public.order_status_history (order_id, from_status, to_status, reason) values ($1,'COMPLETED','COMPLETED','replay')`,
        [o.order],
      )
      expect(
        Number(
          (
            await c.query(
              `select count(*) n from public.order_settlement_lines where order_id=$1`,
              [o.order],
            )
          ).rows[0].n,
        ),
      ).toBe(1)
    })
  })

  it('the rate is fixed when the order is placed: a later change touches neither old lines nor open orders', async () => {
    await withTx(async (c) => {
      const a = await openOrder(c)
      await complete(c, a.order)
      const b = await openOrder(c)
      await setSetting(c, 'vendor_commission_bps', 600)
      await complete(c, b.order)
      for (const x of [a, b])
        expect(await line(c, x.order)).toMatchObject({
          commission_bps: 450,
          commission_kobo: '13500',
        })
    })
  })

  it('rounds half up in whole kobo', async () => {
    await withTx(async (c) => {
      const r = (
        await c.query(
          `select app_private.round_bps(333,450) a, app_private.round_bps(10,450) b, app_private.round_bps(100,450) c`,
        )
      ).rows[0]
      expect([r.a, r.b, r.c]).toEqual(['15', '0', '5']) // 14.985, 0.45 and 4.5
    })
  })

  it('lines and adjustments are immutable and unreachable to ordinary roles', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      await complete(c, o.order)
      for (const sql of [
        `update public.order_settlement_lines set base_kobo = 1`,
        `delete from public.order_settlement_lines`,
      ]) {
        const e = await svc(c, () => failure(c, sql))
        expect(e.message, sql).toMatch(/append-only|not allowed|denied/i)
      }
      const e = await as(c, AAL2(o.owner), () =>
        failure(c, `select * from public.order_settlement_lines`),
      )
      expect(e.code).toBe(PRIV_DENIED)
    })
  })
})

describe('refunds reverse commission proportionally and exactly once', () => {
  it('a partial refund reverses the commission on the refunded product value only', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      await complete(c, o.order)
      const mid = o.items.find((i) => i.unit_price_kobo === 150000)!
      await refundSucceeded(c, o, [{ order_item_id: mid.id, quantity: 1 }])
      const adj = await adjustments(c, o.order)
      expect(adj).toHaveLength(1)
      expect(adj[0]).toMatchObject({
        base_reversed_kobo: '150000',
        commission_reversed_kobo: '6750',
        reason: 'refund_succeeded',
      })
    })
  })

  it('refunding everything in two steps reverses exactly the whole commission (no rounding drift)', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      await complete(c, o.order)
      const [a, b, d] = o.items
      await refundSucceeded(c, o, [{ order_item_id: a!.id, quantity: 1 }]) // 50000
      await refundSucceeded(c, o, [
        { order_item_id: b!.id, quantity: 1 },
        { order_item_id: d!.id, quantity: 1 },
      ])
      const adj = await adjustments(c, o.order)
      const sum = (k: string) => adj.reduce((s, r) => s + BigInt(r[k]), 0n)
      expect(sum('base_reversed_kobo')).toBe(300000n)
      expect(sum('commission_reversed_kobo')).toBe(13500n)
    })
  })

  it('re-running the settlement for the same refund (a retry) adds nothing', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      await complete(c, o.order)
      const id = await refundSucceeded(c, o, null)
      await c.query(`select app_private.settle_refund($1)`, [id])
      await c.query(`select app_private.settle_refund($1)`, [id])
      expect(await adjustments(c, o.order)).toHaveLength(1)
    })
  })

  it('a refund that succeeded before the line existed is applied when the line is created (defensive path)', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c, { status: 'DELIVERED' }) // refundable, but no completion record yet, so no line
      const last = o.items.find((i) => i.unit_price_kobo === 50000)!
      await refundSucceeded(c, o, [{ order_item_id: last.id, quantity: 1 }])
      expect(await line(c, o.order)).toBeUndefined()
      await c.query(
        `insert into public.order_status_history (order_id, from_status, to_status, reason) values ($1, 'DELIVERED', 'COMPLETED', 'test')`,
        [o.order],
      )
      expect((await line(c, o.order)).base_kobo).toBe('300000')
      const adj = await adjustments(c, o.order)
      expect(adj).toHaveLength(1)
      expect(adj[0]).toMatchObject({
        base_reversed_kobo: '50000',
        commission_reversed_kobo: '2250',
      })
    })
  })
})

describe('a refund that Creed carries itself', () => {
  it('leaves the earnings of the shop alone', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      await complete(c, o.order)
      await refunded(c, o.order, { amount: 100000, by: 'creed' })
      expect(await adjustments(c, o.order)).toHaveLength(0)
      // the rest, carried by the shop, comes off the goods as usual
      const fin = await staff(c, 'finance_admin')
      expect((await sendBack(c, fin, o.order)).amount_kobo).toBe(200000)
    })
  })
})

describe('who can read settlement data, and what they see', () => {
  it('a shop sees only its own money: finished orders, orders on their way, refunds, and what is still owed', async () => {
    await withTx(async (c) => {
      const done = await openOrder(c)
      await complete(c, done.order)
      const mid = done.items.find((i) => i.unit_price_kobo === 150000)!
      await refundSucceeded(c, done, [{ order_item_id: mid.id, quantity: 1 }])
      const s = (await callJson(
        c,
        AAL2(done.owner),
        `select public.vendor_settlement_summary($1) r`,
        [done.vendor],
      )) as {
        finalised: Record<string, number>
        pending: Record<string, number>
        balance_kobo: number
        paid_kobo: number
        payments: { amount_kobo: number }[]
        recent: { payable_kobo: number }[]
      }
      expect(s.finalised).toMatchObject({
        orders: 1,
        gross_sales_kobo: 300000,
        commission_kobo: 13500,
        refunded_sales_kobo: 150000,
        commission_reversed_kobo: 6750,
        payable_kobo: 143250,
      })
      expect(s.pending).toMatchObject({ orders: 0, gross_sales_kobo: 0 })
      expect(s.recent[0]!.payable_kobo).toBe(143250)
      expect(s).toMatchObject({ balance_kobo: 143250, paid_kobo: 0, payments: [] })
      // the money team pays part of it: the shop sees the payment, and the rest stays owed
      const fin = await staff(c, 'finance_admin')
      await callJson(c, AAL2(fin), `select public.admin_pay_shop($1,$2,$3) r`, [
        done.vendor,
        100000,
        'Sent to the bank',
      ])
      expect(
        await callJson(c, AAL2(done.owner), `select public.vendor_settlement_summary($1) r`, [
          done.vendor,
        ]),
      ).toMatchObject({
        balance_kobo: 43250,
        paid_kobo: 100000,
        payments: [{ amount_kobo: 100000 }],
      })
    })
  })

  it('another vendor, a customer, staff without the vendor, aal1 and anonymous are refused', async () => {
    await withTx(async (c) => {
      const a = await openOrder(c)
      const b = await openOrder(c)
      for (const who of [AAL2(b.owner), AAL2(a.cust), AAL1(a.owner), null]) {
        expect(
          (await callFails(c, who, `select public.vendor_settlement_summary($1) r`, [a.vendor]))
            .code,
        ).toBe(PRIV_DENIED)
      }
      const support = await staff(c, 'support_agent')
      expect(
        (
          await callFails(c, AAL2(support), `select public.vendor_settlement_summary($1) r`, [
            a.vendor,
          ])
        ).code,
      ).toBe(PRIV_DENIED)
    })
  })

  it('finance and platform admins see totals; support, vendors and customers do not', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      await complete(c, o.order)
      const fin = await staff(c, 'finance_admin')
      const adm = await staff(c, 'platform_admin')
      const support = await staff(c, 'support_agent')
      for (const who of [fin, adm]) {
        const r = (await callJson(c, AAL2(who), `select public.admin_settlement_overview() r`)) as {
          totals: { commission_kobo: number }
        }
        expect(r.totals.commission_kobo).toBeGreaterThanOrEqual(13500)
      }
      for (const who of [AAL2(support), AAL2(o.owner), AAL2(o.cust), AAL1(fin), null]) {
        expect((await callFails(c, who, `select public.admin_settlement_overview() r`)).code).toBe(
          PRIV_DENIED,
        )
      }
    })
  })

  it('the pending figure is an estimate for paid orders that are not completed, and a stranger gets nothing', async () => {
    await withTx(async (c) => {
      const o = await openOrder(c)
      const s = (await callJson(c, AAL2(o.owner), `select public.vendor_settlement_summary($1) r`, [
        o.vendor,
      ])) as {
        pending: { orders: number; gross_sales_kobo: number; estimated_commission_kobo: number }
      }
      expect(s.pending).toMatchObject({
        orders: 1,
        gross_sales_kobo: 300000,
        estimated_commission_kobo: 13500,
      })
      const stranger = await createUser(c, 'stranger')
      expect(
        (
          await callFails(c, AAL2(stranger), `select public.vendor_settlement_summary($1) r`, [
            o.vendor,
          ])
        ).code,
      ).toBe(PRIV_DENIED)
    })
  })
})

describe('a reported order is not paid out', () => {
  it('holds that order’s money, and only that, until the report is closed', () =>
    withTx(async (c) => {
      const [bad, good] = [await openOrder(c), await openOrder(c)]
      await complete(c, bad.order)
      await complete(c, good.order)
      const held = async (vendor: string) =>
        (await c.query(`select app_private.money_held($1, null, 1000000) as k`, [vendor])).rows[0]
          .k as string | null
      expect(await held(bad.vendor)).toBeNull()
      await c.query(
        `insert into public.support_cases (order_id, reporter_id, case_type, description, prior_order_status)
         select id, customer_id, 'damaged', 'It came broken in two places.', status from public.orders where id=$1`,
        [bad.order],
      )
      expect(await held(bad.vendor)).toBe('286500')
      expect(await held(good.vendor)).toBe(good.vendor === bad.vendor ? '286500' : null)
      await c.query(
        `update public.support_cases set status='closed', closed_at=now() where order_id=$1`,
        [bad.order],
      )
      expect(await held(bad.vendor)).toBeNull()
    }))
})

describe('one order’s money can be held by hand', () => {
  it('is for the money team only, holds that order, and lets it go again', () =>
    withTx(async (c) => {
      const o = await openOrder(c)
      await complete(c, o.order)
      const boss = await staff(c, 'platform_admin')
      const stranger = await createUser(c)
      const held = async () =>
        (await c.query(`select app_private.money_held($1, null, 1000000) as k`, [o.vendor])).rows[0]
          .k as string | null
      await as(c, AAL2(stranger), async () => {
        const no = await failure(c, `select public.admin_hold_order($1, 'mine')`, [o.order])
        expect(no?.code).toBe('42501')
      })
      await as(c, AAL2(boss), () =>
        c.query(`select public.admin_hold_order($1, 'The customer called about it')`, [o.order]),
      )
      expect(await held()).toBe('286500')
      await as(c, AAL2(boss), () => c.query(`select public.admin_free_order($1)`, [o.order]))
      expect(await held()).toBeNull()
    }))
})
