import 'server-only'
import { friendlyDbError } from '@/lib/db-errors'
import { paystackConfig } from '@/lib/env'
import { logger } from '@/lib/logger'
import { belowMinimum, MIN_ORDER_MESSAGE } from '@/lib/min-order'
import { siteUrl } from '@/lib/site'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { signedInEmail } from '@/server/modules/identity-and-access/guard'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { KeyRefused, initializeTransaction } from './paystack'
import { buildSplit, describeSplit } from './split'
import { ensureSubaccounts } from './subaccounts'

type Prep = {
  reference: string
  amount_kobo: number
  order_number: string
  split_shares?: unknown
}
/** Where to send the person to pay, or why that is not possible. */
export type PayStart = { url: string } | { error: string }

const UNREACHABLE = 'We could not reach the payment company. Please try again in a moment.'

/**
 * Starts the Paystack payment for a prepared payment. If Paystack refuses the shop split, the payment is started again WITHOUT
 * the split (and the shares are cleared in our books, so Creed pays the shop for those orders by hand). A customer
 * is never stopped from paying because of the split.
 */
async function startPayment(prep: Prep, email: string): Promise<string> {
  const base = {
    email,
    amountKobo: Number(prep.amount_kobo),
    reference: prep.reference,
    callbackUrl: `${siteUrl()}/api/payments/return`,
    orderNumber: prep.order_number,
  }
  const split = buildSplit(prep.split_shares, Number(prep.amount_kobo))
  const svc = createSupabaseServiceClient()
  let init
  try {
    init = await initializeTransaction({ ...base, split })
  } catch (e) {
    // a key that is gone is not the split's fault, and the second try would fail as well
    if (!split || (e instanceof KeyRefused && e.status === 401)) throw e
    const sent = describeSplit(split, base.amountKobo)
    logger.error('paystack refused the shop split; paying without it', { err: String(e), sent })
    notifyAdmin({ type: 'split_refused', reason: String(e) })
    // keep Paystack's reason AND the numbers we sent in the database so they can be read later (the host's logs only last an hour)
    await svc
      .from('payment_groups')
      .update({ split_error: `${String(e).slice(0, 250)} | sent: ${sent}`.slice(0, 900) })
      .eq('reference', prep.reference)
    await svc.rpc('payment_group_clear_split', { p_reference: prep.reference })
    init = await initializeTransaction({ ...base, split: null })
  }
  await svc.rpc('payment_set_access_code', {
    p_reference: prep.reference,
    p_access_code: init.access_code,
  })
  return init.authorization_url
}

async function open(prep: Prep): Promise<PayStart> {
  if (belowMinimum(Number(prep.amount_kobo))) return { error: MIN_ORDER_MESSAGE }
  const email = await signedInEmail()
  if (!email) return { error: 'Please sign in again.' }
  try {
    return { url: await startPayment(prep, email) }
  } catch (e) {
    logger.error('paystack initialize failed', { err: String(e) })
    return { error: UNREACHABLE }
  }
}
async function mayPay(userId: string): Promise<{ error: string } | null> {
  if (!paystackConfig()) return { error: 'Online payment is not open yet.' }
  if (!(await rateLimit(`payinit:${userId}`, 600, 15)))
    return { error: 'Too many payment attempts. Please wait a few minutes.' }
  return null
}

/** One unpaid order. The amount comes from the database. */
export async function startOrderPayment(userId: string, orderId: string): Promise<PayStart> {
  const no = await mayPay(userId)
  if (no) return no
  const sb = await createSupabaseServerClient()
  // each shop's own Paystack sub-account (only when that is switched on): made before the payment is prepared
  const own = await sb.from('orders').select('vendor_id').eq('id', orderId)
  await ensureSubaccounts((own.data ?? []).map((o) => o.vendor_id as string))
  const { data, error } = await sb.rpc('payment_prepare', { p_order: orderId })
  return error ? { error: friendlyDbError(error) } : open(data as Prep)
}

/** Every unpaid order of a checkout: several shops, one payment. */
export async function startCheckoutPayment(userId: string, checkoutId: string): Promise<PayStart> {
  const no = await mayPay(userId)
  if (no) return no
  const sb = await createSupabaseServerClient()
  const own = await sb.from('orders').select('vendor_id').eq('checkout_id', checkoutId)
  await ensureSubaccounts([...new Set((own.data ?? []).map((o) => o.vendor_id as string))])
  const { data, error } = await sb.rpc('payment_prepare_checkout', { p_checkout: checkoutId })
  return error ? { error: friendlyDbError(error) } : open(data as Prep)
}

/** A sponsored place for one of the shop's items. */
export async function startBoostPayment(
  userId: string,
  product: string,
  days: number,
): Promise<PayStart> {
  const no = await mayPay(userId)
  if (no) return no
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('boost_prepare', { p_product: product, p_days: days })
  if (error) return { error: friendlyDbError(error) }
  const b = data as { reference: string; amount_kobo: number }
  return open({
    reference: b.reference,
    amount_kobo: b.amount_kobo,
    order_number: `Sponsored place, ${days} ${days === 1 ? 'day' : 'days'}`,
  })
}
