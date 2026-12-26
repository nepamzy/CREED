'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { paystackConfig } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { done, failed, gate, type ActionState } from '@/server/modules/shared/action-helpers'
import { checkPayment } from './check'
import { startCheckoutPayment, startOrderPayment } from './start'

/** Starts a Paystack payment for an unpaid order. The amount is read from the database, not the form. */
export async function payWithPaystackAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const orderId = String(fd.get('orderId') ?? '')
  if (!z.uuid().safeParse(orderId).success) return failed('That order was not found.')
  const gated = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in gated) return gated.state
  const r = await startOrderPayment(gated.who.userId!, orderId)
  if ('error' in r) return failed(r.error)
  redirect(r.url)
}

/** Starts one Paystack payment for every unpaid order of a checkout (several shops, one payment). */
export async function payCheckoutAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const checkoutId = String(fd.get('checkoutId') ?? '')
  if (!z.uuid().safeParse(checkoutId).success) return failed('That checkout was not found.')
  const gated = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in gated) return gated.state
  const r = await startCheckoutPayment(gated.who.userId!, checkoutId)
  if ('error' in r) return failed(r.error)
  redirect(r.url)
}

/**
 * "I have paid, confirm my payment": asks Paystack directly about the customer's payment(s) for an order (or for every order
 * of a checkout) and lets the database apply the answer. Safe to press more than once. Needs no webhook.
 */
export async function confirmPaymentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const orderId = String(fd.get('orderId') ?? '')
  const checkoutId = String(fd.get('checkoutId') ?? '')
  if (!z.uuid().safeParse(orderId).success && !z.uuid().safeParse(checkoutId).success)
    return failed('That order was not found.')
  const gated = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in gated) return gated.state
  if (!paystackConfig()) return failed('Online payment is not open yet.')
  if (!(await rateLimit(`payconfirm:${gated.who.userId}`, 600, 12)))
    return failed('Too many tries. Please wait a few minutes and try again.')
  // the customer's own orders only (row security): this proves the order belongs to them
  const sb = await createSupabaseServerClient()
  const mine = z.uuid().safeParse(orderId).success
    ? await sb.from('orders').select('id').eq('id', orderId)
    : await sb.from('orders').select('id').eq('checkout_id', checkoutId)
  const ids = (mine.data ?? []).map((o) => o.id as string)
  if (ids.length === 0) return failed('That order was not found.')
  // a checkout with several shops can be paid in parts: what is not settled counts first
  const state = async () => {
    const all = await Promise.all(ids.map((id) => sb.rpc('my_payment_state', { p_order: id })))
    return NEWS.find((n) => all.some((r) => r.data === n)) ?? 'open'
  }
  let now: PaymentState = await state()
  let answered = true
  if (now === 'open') {
    // the newest tries first: whoever tried again paid with one of those
    const { data } = await createSupabaseServiceClient()
      .from('payment_groups')
      .select('reference, payment_group_orders!inner(order_id)')
      .in('payment_group_orders.order_id', ids)
      .in('status', ['initialized', 'failed'])
      .order('created_at', { ascending: false })
      .limit(5)
    try {
      const answers = await Promise.all((data ?? []).map((g) => checkPayment(String(g.reference))))
      answered = answers.every(Boolean)
    } catch (e) {
      logger.error('payment check refused', { err: String(e) })
      answered = false
    }
    now = await state()
  }
  revalidatePath('/orders')
  for (const id of ids) revalidatePath(`/orders/${id}`)
  if (now === 'paid') return done('Your payment is here. Thank you!')
  if (now === 'open' && !answered)
    return failed(
      'Paystack is not answering. Please do not pay again. Try this button in a minute.',
    )
  return failed(NOT_YET[now])
}

const NEWS = ['open', 'wrong_amount', 'too_late', 'never_started', 'paid'] as const
type PaymentState = (typeof NEWS)[number]
const NOT_YET: Record<Exclude<PaymentState, 'paid'>, string> = {
  open: 'Paystack does not have your money yet. A bank transfer can take a few minutes. Please do not pay again: we keep asking Paystack, and you can press this button again.',
  never_started: 'No payment was started for this order yet.',
  too_late:
    'Your money came after this order had ended. We have been told and will send it back to you.',
  wrong_amount:
    'Your money came, but the amount is not the one we asked for. We have been told and are looking at it.',
}
