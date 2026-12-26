import 'server-only'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { checkPayment } from './check'

/** What Paystack hands back in the address. */
export const isReference = (r: string) => /^[A-Za-z0-9._=-]{8,100}$/.test(r)

/**
 * Somebody is back from Paystack with this reference. Coming back proves nothing: Paystack is asked, the database applies the answer, and
 * this says which page shows it. A payment of somebody else leads to their own orders and is not asked about.
 */
export async function cameBack(reference: string, userId: string): Promise<string> {
  const ask = async () => {
    if (!(await rateLimit(`payverify:${userId}`, 300, 20))) return
    try {
      await checkPayment(reference)
    } catch (e) {
      logger.error('payment verify failed', { err: String(e) })
    }
  }
  const svc = createSupabaseServiceClient()
  // A shop paid for a place at the top of the lists: that payment has its own table and its own page.
  if (reference.startsWith('CRB-')) {
    const boost = async () =>
      (
        await svc
          .from('boosts')
          .select('created_by, status')
          .eq('reference', reference)
          .maybeSingle()
      ).data as { created_by: string | null; status: string } | null
    if ((await boost())?.created_by !== userId) return '/vendor/promote'
    await ask()
    return `/vendor/promote?paid=${(await boost())?.status === 'unpaid' ? '0' : '1'}#top`
  }
  // A payment covers one order or several (one checkout with more than one shop): look the reference up as a payment
  // group first, then as a single legacy transaction.
  const { data: grp } = await svc
    .from('payment_groups')
    .select('id, customer_id, payment_group_orders(order_id, orders(checkout_id))')
    .eq('reference', reference)
    .maybeSingle()
  type Grp = {
    customer_id: string
    payment_group_orders: { order_id: string; orders: { checkout_id: string | null } | null }[]
  }
  const g = grp as Grp | null
  let landing = '/orders'
  if (g) {
    if (g.customer_id !== userId) return '/orders'
    const ids = g.payment_group_orders.map((x) => x.order_id)
    const checkout = g.payment_group_orders[0]?.orders?.checkout_id ?? null
    landing =
      ids.length === 1 ? `/orders/${ids[0]}` : checkout ? `/checkout/placed/${checkout}` : '/orders'
  } else {
    const { data: txn } = await svc
      .from('payment_transactions')
      .select('order_id, orders!inner(customer_id)')
      .eq('reference', reference)
      .maybeSingle()
    const owner = (txn as { orders?: { customer_id?: string } } | null)?.orders?.customer_id
    if (!txn || owner !== userId) return '/orders'
    landing = `/orders/${txn.order_id as string}`
  }
  await ask()
  // the page says what happened: paid, or still on its way
  return `${landing}?paying=1`
}
