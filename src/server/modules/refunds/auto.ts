import 'server-only'
import { logger } from '@/lib/logger'
import { paystackConfig } from '@/lib/env'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import {
  RefundRejected,
  createRefund,
  fetchRefund,
  findRefund,
  type RefundOutcome,
} from '@/server/modules/payments/paystack'

/**
 * The money of an order that the shop declined or that Creed stopped goes back by itself. The database writes the refund down first
 * (the full amount, "processing"); this asks Paystack to return the money and writes down what happened. Safe to run again: the database
 * hands back the same refund, and a refund that already has a Paystack id is only checked, never asked for twice.
 */
export type AutoRefundResult =
  'nothing_to_refund' | 'refunded' | 'waiting_for_paystack' | 'failed' | 'unavailable'

type Started = {
  id: string
  amount_kobo: number
  reference: string
  provider_ref: string | null
  mode: string
  /** who stopped the order */
  by?: 'shop' | 'creed'
  /** `staff`: a person sent it, and Paystack did not answer them */
  source?: 'auto' | 'staff'
}

export async function startAutoRefund(orderId: string): Promise<AutoRefundResult> {
  const cfg = paystackConfig()
  if (!cfg) return 'unavailable'
  const sb = createSupabaseServiceClient()
  const { data, error } = await sb.rpc('refund_auto_start', {
    p_order: orderId,
    p_mode: cfg.mode === 'live' ? 'paystack_live' : 'paystack_test',
  })
  if (error) {
    logger.error('auto refund could not start', { code: error.code })
    return 'unavailable'
  }
  if (!data) return 'nothing_to_refund'
  return await settle(data as Started)
}

/** Writes down how a refund ended. When the customer would be left waiting, the database puts it on the administrators' list and they get an e-mail. */
export async function recordOutcome(
  refundId: string,
  outcome: 'succeeded' | 'failed' | 'unknown' | 'needs_account',
  ref: string | null,
  detail: string,
) {
  const { data, error } = await createSupabaseServiceClient().rpc('refund_provider_outcome', {
    p_refund: refundId,
    p_outcome: outcome,
    p_provider_ref: ref,
    p_detail: detail.slice(0, 300),
  })
  if (error) return logger.error('refund outcome not saved', { code: error.code })
  const r = data as { tell?: boolean; order_id?: string }
  if (r.tell && r.order_id)
    notifyAdmin({
      type: outcome === 'failed' ? 'refund_failed' : 'refund_needs_account',
      orderId: r.order_id,
    })
}

async function settle(r: Started): Promise<AutoRefundResult> {
  const sb = createSupabaseServiceClient()
  let outcome: RefundOutcome
  try {
    if (r.provider_ref) outcome = await fetchRefund(r.provider_ref)
    else {
      const there = r.source === 'staff' ? await findRefund(r.id) : null
      if (r.source === 'staff' && !there) {
        // it never got there; a person decides if it is sent again
        await recordOutcome(r.id, 'unknown', null, 'Paystack does not have this refund')
        return 'waiting_for_paystack'
      }
      outcome =
        there ??
        (await createRefund({
          id: r.id,
          reference: r.reference,
          amountKobo: r.amount_kobo,
          note: r.by === 'creed' ? 'Your order was stopped.' : 'The shop declined your order.',
        }))
      if (outcome.ref)
        await sb.rpc('refund_set_provider_ref', { p_refund: r.id, p_ref: outcome.ref })
    }
  } catch (e) {
    if (e instanceof RefundRejected && !r.provider_ref) {
      await recordOutcome(r.id, 'failed', null, `paystack refused: ${e.message}`)
      return 'failed'
    }
    logger.warn('auto refund will be retried', { err: e instanceof Error ? e.name : 'error' })
    return 'waiting_for_paystack'
  }
  if (outcome.state === 'processed') {
    await recordOutcome(
      r.id,
      'succeeded',
      outcome.ref ?? `paystack-refund-${r.id}`,
      'paystack processed the refund',
    )
    return 'refunded'
  }
  if (outcome.state === 'failed') {
    await recordOutcome(r.id, 'failed', null, 'paystack could not complete the refund')
    return 'failed'
  }
  if (outcome.state === 'needs_account')
    await recordOutcome(r.id, 'needs_account', null, 'paystack asks for the customer’s account')
  return 'waiting_for_paystack'
}

/** The daily safety net: start refunds that never started, and re-check ones still waiting. */
export async function settleAutoRefunds(
  limit = 20,
): Promise<{ started: number; checked: number; unavailable?: boolean }> {
  if (!paystackConfig()) return { started: 0, checked: 0, unavailable: true }
  const sb = createSupabaseServiceClient()
  let started = 0
  let checked = 0
  const missing = await sb.rpc('refund_auto_missing', { p_limit: limit })
  for (const orderId of (missing.data as string[] | null) ?? []) {
    await startAutoRefund(orderId)
    started++
  }
  const open = await sb.rpc('refund_auto_unfinished', { p_limit: limit })
  for (const r of (open.data as Started[] | null) ?? []) {
    await settle(r)
    checked++
  }
  return { started, checked }
}

/** What Paystack tells us by itself about a refund. */
export async function applyRefundEvent(a: {
  /** the payment */
  reference: string
  /** the refund's number: ours, when it was sent from here and Paystack repeats it */
  refundReference: string
  /** Paystack's own id of the refund, when it says it */
  refundId: string
  amountKobo: number | null
  outcome: 'succeeded' | 'failed' | 'needs_account'
}): Promise<'applied' | 'unknown'> {
  const ours = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(a.refundReference)
  const found = await createSupabaseServiceClient().rpc('refund_find_processing', {
    p_reference: a.reference,
    p_amount: a.amountKobo,
    p_own: ours ? a.refundReference : null,
  })
  if (found.error) throw new Error(`refund_find_processing ${found.error.code}`)
  if (!found.data) return 'unknown'
  await recordOutcome(
    found.data as string,
    a.outcome,
    a.refundId ? `paystack-refund-${a.refundId}` : null,
    `paystack event: ${a.outcome}`,
  )
  return 'applied'
}
