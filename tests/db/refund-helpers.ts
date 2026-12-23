import type { PoolClient } from 'pg'
import {
  AAL2,
  addToCart,
  createOrderAs,
  createUser,
  fixPricing,
  giveRole,
  mkProduct,
  mkVendor,
  payOrder,
  svc,
} from './helpers'
import { callFails, callJson } from './rider-helpers'

export { callFails, callJson }

export type Piece = { order_item_id: string; quantity: number }

/** A paid PICKUP order with three lines (1000, 1500 and 500 naira) forced to the given status. */
export async function paidOrder(c: PoolClient, o: { status?: string; discountKobo?: number } = {}) {
  await fixPricing(c, { delivery: 0 })
  const owner = await createUser(c, 'owner')
  const vendor = await mkVendor(c, { owner })
  const prices = [100000, 150000, 50000]
  const products: string[] = []
  for (const price of prices) products.push(await mkProduct(c, vendor.id, { price, stock: 50 }))
  const cust = await createUser(c, 'cust')
  for (const p of products) await addToCart(c, AAL2(cust), p, 1)
  const order = await createOrderAs(c, AAL2(cust), 'pickup', null)
  await payOrder(c, AAL2(cust), order)
  if (o.discountKobo)
    await c.query(
      `update public.orders set discount_kobo=$2, total_kobo = total_kobo - $2 where id=$1`,
      [order, o.discountKobo],
    )
  await c.query(`update public.orders set status=$2 where id=$1`, [order, o.status ?? 'COMPLETED'])
  const items = (
    await c.query(
      `select id, product_name, quantity, unit_price_kobo, line_total_kobo from public.order_items where order_id=$1 order by unit_price_kobo`,
      [order],
    )
  ).rows.map((r) => ({
    id: r.id as string,
    product_name: r.product_name as string,
    quantity: Number(r.quantity),
    unit_price_kobo: Number(r.unit_price_kobo),
  }))
  const received = Number(
    (
      await c.query(
        `select coalesce(sum(amount_kobo),0) n from public.ledger_entries where order_id=$1 and entry_type='payment_received'`,
        [order],
      )
    ).rows[0].n,
  )
  return { owner, vendor: vendor.id, cust, order, items, received, products }
}

export async function staff(
  c: PoolClient,
  role: 'support_agent' | 'finance_admin' | 'platform_admin',
) {
  const id = await createUser(c, role)
  await giveRole(c, id, role)
  return id
}

export type Back = {
  /** Which items; nothing = everything that is left. */
  items?: Piece[] | null
  /** An amount instead of items. */
  amount?: number | null
  /** Who carries it: the shop (usual) or Creed. */
  by?: string
  reason?: string
  key?: string
  mode?: string
  report?: string | null
}
export const SEND_BACK = `select public.staff_refund($1,$2::jsonb,$3,$4,$5,$6,$7,$8) r`
export const sendBackArgs = (order: string, o: Back = {}) => [
  order,
  o.items ? JSON.stringify(o.items) : null,
  o.amount ?? null,
  o.by ?? 'shop',
  o.reason ?? 'The item was missing from the order',
  o.key ?? `key-${Math.random().toString(36).slice(2)}-${Date.now()}`,
  o.mode ?? 'paystack_test',
  o.report ?? null,
]
/** Somebody of the money team sends money back; Paystack has not answered yet. */
export const sendBack = (c: PoolClient, fin: string, order: string, o: Back = {}) =>
  callJson(c, AAL2(fin), SEND_BACK, sendBackArgs(order, o)) as Promise<{
    id: string
    status: string
    amount_kobo: number
    reference: string
    replayed: boolean
  }>

/** What Paystack says about it. Only the app's own server can pass it on. */
export const paystackSays = (
  c: PoolClient,
  refund: string,
  o: 'succeeded' | 'failed' | 'unknown' | 'needs_account',
  ref: string | null = `RF-${refund.slice(0, 8)}`,
) =>
  svc(
    c,
    async () =>
      (
        await c.query(`select public.refund_provider_outcome($1,$2,$3,'Paystack') r`, [
          refund,
          o,
          ref,
        ])
      ).rows[0].r as { ok: boolean; status?: string; replayed?: boolean; conflict?: boolean },
  )

/** Sent back, and Paystack says it arrived. */
export async function refunded(c: PoolClient, order: string, o: Back = {}) {
  const r = await sendBack(c, await staff(c, 'finance_admin'), order, o)
  await paystackSays(c, r.id, 'succeeded')
  return r.id
}

export const refundRow = async (c: PoolClient, id: string) =>
  (await c.query(`select * from public.refunds where id=$1`, [id])).rows[0]

export const orderStatusOf = async (c: PoolClient, id: string) =>
  (await c.query(`select status from public.orders where id=$1`, [id])).rows[0].status as string
