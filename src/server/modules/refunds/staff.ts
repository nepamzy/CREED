import 'server-only'
import type { DbError } from '@/lib/db-errors'
import { paystackConfig } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import {
  KeyRefused,
  RefundRejected,
  createRefund,
  type RefundOutcome,
} from '@/server/modules/payments/paystack'
import { recordOutcome } from './auto'

export type MoneyBack =
  /** gone; Paystack is still working on it; it waits for the customer's account; this same form was sent before; nobody knows yet; no */
  | {
      state: 'sent' | 'on_the_way' | 'needs_account' | 'sent_before' | 'no_answer' | 'failed'
      kobo: number
      why?: string
    }
  /** Paystack is not connected */
  | { state: 'off' }
  /** the database did not allow it */
  | { state: 'refused'; error: DbError }

/**
 * A person of Creed sends money of an order back. The database decides how much may go and writes the refund down first; only then
 * Paystack is asked. The same form can never send twice, because its key belongs to one refund.
 */
export async function sendMoneyBack(a: {
  orderId: string
  /** pieces that the money is for, or nothing */
  items: { order_item_id: string; quantity: number }[] | null
  /** an amount of its own, or nothing. Without items and amount everything that is left goes back. */
  amountKobo: number | null
  carriedBy: 'shop' | 'creed'
  reason: string
  key: string
  caseId?: string | null
}): Promise<MoneyBack> {
  const cfg = paystackConfig()
  if (!cfg) return { state: 'off' }
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('staff_refund', {
    p_order: a.orderId,
    p_items: a.items,
    p_amount_kobo: a.amountKobo,
    p_carried_by: a.carriedBy,
    p_reason: a.reason,
    p_key: a.key,
    p_mode: cfg.mode === 'live' ? 'paystack_live' : 'paystack_test',
    p_case: a.caseId ?? null,
  })
  if (error) return { state: 'refused', error }
  const r = data as { id: string; amount_kobo: number; reference: string; replayed: boolean }
  const kobo = Number(r.amount_kobo)
  if (r.replayed) return { state: 'sent_before', kobo }

  const service = createSupabaseServiceClient()
  let outcome: RefundOutcome
  try {
    outcome = await createRefund({
      id: r.id,
      reference: r.reference,
      amountKobo: kobo,
      note: 'Your money back from Creed.',
    })
  } catch (e) {
    // refused for good, or our key was turned away: nothing left the account, and the person who sent it is looking at the answer
    if (e instanceof RefundRejected || e instanceof KeyRefused) {
      await recordOutcome(r.id, 'failed', null, `paystack refused: ${e.message}`)
      return { state: 'failed', kobo, why: e.message }
    }
    logger.error('paystack did not answer a refund', { err: e instanceof Error ? e.name : 'error' })
    await recordOutcome(r.id, 'unknown', null, 'Paystack did not answer')
    return { state: 'no_answer', kobo }
  }
  if (outcome.ref)
    await service.rpc('refund_set_provider_ref', { p_refund: r.id, p_ref: outcome.ref })
  if (outcome.state === 'processed') {
    await recordOutcome(
      r.id,
      'succeeded',
      outcome.ref ?? `paystack-refund-${r.id}`,
      'paystack processed the refund',
    )
    return { state: 'sent', kobo }
  }
  if (outcome.state === 'failed') {
    await recordOutcome(r.id, 'failed', null, 'paystack could not complete the refund')
    return { state: 'failed', kobo }
  }
  if (outcome.state === 'needs_account') {
    await recordOutcome(r.id, 'needs_account', null, 'paystack asks for the customer’s account')
    return { state: 'needs_account', kobo }
  }
  return { state: 'on_the_way', kobo }
}
