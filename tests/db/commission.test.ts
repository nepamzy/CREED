import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL2,
  addToCart,
  createOrderAs,
  createUser,
  fixPricing,
  mkProduct,
  mkVendor,
  payOrder,
  pool,
  withTx,
} from './helpers'
import { as } from './helpers'

afterAll(async () => {
  await pool.end()
})

/**
 * The commission on REAL orders (cart, checkout, payment): a share of the goods after the shop's own discount, delivery
 * excluded, in whole kobo rounded half up. The stored line is compared with an independent calculation in whole numbers.
 */
const halfUp = (amount: bigint, bps: bigint) => (amount * bps + 5000n) / 10000n

async function realOrder(
  c: PoolClient,
  prices: number[],
  fulfilment: 'pickup' | 'delivery' = 'pickup',
) {
  await fixPricing(c, { delivery: fulfilment === 'delivery' ? 50000 : 0 })
  const owner = await createUser(c, 'owner')
  const vendor = await mkVendor(c, { owner })
  const cust = await createUser(c, 'cust')
  let point: string | null = null
  if (fulfilment === 'delivery') {
    const { mkDeliveryPoint } = await import('./helpers')
    point = await mkDeliveryPoint(c)
  }
  for (const price of prices)
    await addToCart(c, AAL2(cust), await mkProduct(c, vendor.id, { price, stock: 50 }), 1)
  const order = await createOrderAs(c, AAL2(cust), fulfilment, point)
  await payOrder(c, AAL2(cust), order)
  return { owner, vendor: vendor.id, cust, order }
}
const complete = (c: PoolClient, order: string) =>
  c.query(
    `insert into public.order_status_history (order_id, from_status, to_status, reason) values ($1,'PAID','COMPLETED','test')`,
    [order],
  )
const line = async (c: PoolClient, order: string) =>
  (
    await c.query(
      `select base_kobo, commission_kobo, due_kobo, delivery_fee_kobo, commission_bps from public.order_settlement_lines where order_id=$1`,
      [order],
    )
  ).rows

describe('commission on orders created through the real checkout path', () => {
  it.each([
    [[15003]], // just above the least that can be paid online
    [[1999, 12345, 1111]], // odd kobo amounts
    [[100000, 150000, 50000]],
    [[22222, 22222, 22222, 22222]],
    [[98765432]],
  ])(
    'items %j: the stored commission equals the independent calculation, and commission + shop = the goods',
    async (prices) => {
      await withTx(async (c) => {
        const o = await realOrder(c, prices)
        await complete(c, o.order)
        const [l] = await line(c, o.order)
        const base = BigInt(prices.reduce((s, p) => s + p, 0))
        expect(BigInt(l.base_kobo)).toBe(base)
        expect(BigInt(l.commission_kobo)).toBe(halfUp(base, 450n))
        expect(BigInt(l.commission_kobo) + BigInt(l.due_kobo)).toBe(base)
        expect(l.commission_bps).toBe(450)
      })
    },
  )

  it('delivery is excluded from the base: a delivery order with a fee still has a base of the product subtotal; the fee is only recorded', async () => {
    await withTx(async (c) => {
      const o = await realOrder(c, [150000, 50000], 'delivery')
      const ord = (
        await c.query(
          `select items_total_kobo, delivery_fee_kobo, total_kobo from public.orders where id=$1`,
          [o.order],
        )
      ).rows[0]
      expect(Number(ord.delivery_fee_kobo)).toBe(50000)
      expect(Number(ord.total_kobo)).toBe(Number(ord.items_total_kobo) + 50000)
      await complete(c, o.order)
      const [l] = await line(c, o.order)
      expect(Number(l.base_kobo)).toBe(200000)
      expect(Number(l.commission_kobo)).toBe(9000)
      expect(Number(l.delivery_fee_kobo)).toBe(50000)
    })
  })

  it('a promo code of the shop lowers the goods before the commission; the shop pays for its own code', async () => {
    await withTx(async (c) => {
      await fixPricing(c, { delivery: 0 })
      const owner = await createUser(c, 'owner')
      const vendor = await mkVendor(c, { owner })
      const cust = await createUser(c, 'cust')
      await c.query(
        `insert into public.promo_codes (code, kind, percent_bps, vendor_id) values ('TESTTEN', 'percent', 1000, $1)`,
        [vendor.id],
      )
      await addToCart(c, AAL2(cust), await mkProduct(c, vendor.id, { price: 100000, stock: 5 }), 1)
      const order = await as(c, AAL2(cust), async () => {
        const r = await c.query(
          `select public.create_orders($1::jsonb, null, 'promo-order-key-1', false, null, 'TESTTEN') r`,
          [JSON.stringify({ [vendor.id]: 'pickup' })],
        )
        return r.rows[0].r.orders[0].id as string
      })
      await payOrder(c, AAL2(cust), order)
      await complete(c, order)
      expect((await line(c, order))[0]).toMatchObject({
        base_kobo: '90000',
        commission_kobo: '4050',
        due_kobo: '85950',
      })
    })
  })

  it('a rate change never touches an order that was already placed; the next order uses the new rate', async () => {
    await withTx(async (c) => {
      const o1 = await realOrder(c, [100000])
      await complete(c, o1.order)
      await c.query(
        `update public.platform_settings set value = '500'::jsonb where key = 'vendor_commission_bps'`,
      )
      const [l1] = await line(c, o1.order)
      expect(l1.commission_bps).toBe(450)
      expect(Number(l1.commission_kobo)).toBe(4500)
      const product = await mkProduct(c, o1.vendor, { price: 100000, stock: 5 })
      await addToCart(c, AAL2(o1.cust), product, 1)
      const next = await createOrderAs(c, AAL2(o1.cust), 'pickup', null)
      await payOrder(c, AAL2(o1.cust), next)
      await complete(c, next)
      expect((await line(c, next))[0]).toMatchObject({
        commission_bps: 500,
        commission_kobo: '5000',
        due_kobo: '95000',
      })
    })
  })

  it('cancelled or unpaid orders never produce a settlement line; only COMPLETED does', async () => {
    await withTx(async (c) => {
      await fixPricing(c, { delivery: 0 })
      const owner = await createUser(c, 'owner')
      const vendor = await mkVendor(c, { owner })
      const cust = await createUser(c, 'cust')
      await addToCart(c, AAL2(cust), await mkProduct(c, vendor.id, { price: 50000, stock: 5 }), 1)
      const order = await createOrderAs(c, AAL2(cust), 'pickup', null) // PENDING_PAYMENT
      expect(await line(c, order)).toHaveLength(0)
      await as(c, AAL2(cust), () => c.query(`select public.cancel_unpaid_order($1)`, [order]))
      expect(await line(c, order)).toHaveLength(0)
    })
  })
})
