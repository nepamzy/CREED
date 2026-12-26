import 'server-only'
import { paystackConfig } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { applyPaymentEvent } from './apply'
import { verifyToCall } from './events'
import { KeyRefused, ReferenceUnknown, verifyTransaction } from './paystack'

/**
 * Asks Paystack about one payment and lets the database apply the answer. Safe to repeat. This is what makes Creed work without Paystack
 * calling back: the return page, the customer's button and the timer all come through here. False when Paystack gave no answer.
 */
export async function checkPayment(reference: string): Promise<boolean> {
  try {
    const event = verifyToCall(reference, await verifyTransaction(reference))
    if (event) await applyPaymentEvent(event)
  } catch (e) {
    if (e instanceof KeyRefused) throw e
    // a payment that never got as far as Paystack is an answer as well
    if (!(e instanceof ReferenceUnknown)) {
      logger.error('payment check failed', { err: String(e) })
      return false
    }
  }
  const { error } = await createSupabaseServiceClient().rpc('payment_checked', {
    p_reference: reference,
  })
  if (error) logger.error('payment check not written down', { code: error.code })
  return true
}

/** The timer: every payment that was opened and has no end yet. A few at a time, so that one slow answer does not hold up the rest. */
export async function checkOpenPayments(limit = 40): Promise<{ asked: number; silent: number }> {
  if (!paystackConfig()) return { asked: 0, silent: 0 }
  const { data, error } = await createSupabaseServiceClient().rpc('payments_to_check', {
    p_limit: limit,
  })
  if (error) throw new Error(error.code)
  const references = (data as string[] | null) ?? []
  let silent = 0
  for (let i = 0; i < references.length; i += 8) {
    const answers = await Promise.all(references.slice(i, i + 8).map(checkPayment))
    silent += answers.filter((ok) => !ok).length
    if (silent >= 8) break // Paystack is not there: the next round tries again
  }
  return { asked: references.length, silent }
}
