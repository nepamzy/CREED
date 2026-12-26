import { NextResponse } from 'next/server'
import { paystackConfig } from '@/lib/env'
import { logger } from '@/lib/logger'
import { applyRefundEvent } from '@/server/modules/refunds/auto'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { applyPaymentEvent } from '@/server/modules/payments/apply'
import { isOurs, readDispute } from '@/server/modules/payments/disputes'
import { webhookToCall } from '@/server/modules/payments/events'
import { fromPaystack } from '@/server/modules/payments/signature'
import { whereFrom } from '@/server/modules/identity-and-access/device'

export const dynamic = 'force-dynamic'
const MAX_BYTES = 64 * 1024

/**
 * Paystack webhook. Order of checks: configured -> size -> signature over the RAW body -> JSON -> known event.
 * Unknown events get 200 (so the provider stops retrying); processing failures get 500 (so it retries).
 */
export async function POST(req: Request) {
  const cfg = paystackConfig()
  // without a way to check the sender nothing is read; Paystack asks again for three days
  if (!cfg?.hears) return NextResponse.json({ error: 'not_configured' }, { status: 503 })
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_BYTES) return NextResponse.json({ error: 'too_large' }, { status: 413 })
  const raw = await req.text()
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: 'too_large' }, { status: 413 })
  if (!fromPaystack(raw, req.headers, cfg)) {
    logger.warn('paystack webhook rejected: bad signature')
    // somebody pretends to be Paystack, or the key was changed: the guard counts it and tells the owner when it goes on
    await createSupabaseServiceClient().rpc('payment_forged', {
      p_place: (await whereFrom()).place,
    })
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 })
  }
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 })
  }
  const ev = body as { event?: unknown }
  if (typeof ev.event === 'string' && ev.event.startsWith('refund.')) {
    const d = (ev as { data?: Record<string, unknown> | null }).data
    const word = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
    const reference = word(d?.transaction_reference)
    const outcome =
      ev.event === 'refund.processed'
        ? 'succeeded'
        : ev.event === 'refund.failed'
          ? 'failed'
          : ev.event === 'refund.needs-attention'
            ? 'needs_account'
            : null
    if (reference && outcome) {
      try {
        await applyRefundEvent({
          reference,
          refundReference: word(d?.refund_reference),
          refundId: word(d?.id),
          amountKobo: /^\d+$/.test(word(d?.amount)) ? Number(d?.amount) : null,
          outcome,
        })
      } catch (e) {
        logger.error('refund webhook failed', { err: String(e).slice(0, 120) })
        return NextResponse.json({ error: 'processing_failed' }, { status: 500 })
      }
    }
    return NextResponse.json({ ok: true, outcome: 'refund' })
  }
  if (typeof ev.event === 'string' && ev.event.startsWith('charge.dispute.')) {
    const d = readDispute(body)
    if (!d || !isOurs(d.reference)) return NextResponse.json({ ok: true, outcome: 'ignored' })
    const { data, error } = await createSupabaseServiceClient().rpc('payment_dispute', {
      p_id: d.id,
      p_reference: d.reference,
      p_amount: d.amountKobo,
      p_status: d.status,
      p_resolution: d.resolution,
      p_answer_by: d.answerBy,
    })
    if (error) {
      logger.error('dispute not written down', { sqlstate: error.code })
      return NextResponse.json({ error: 'processing_failed' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, outcome: `dispute_${data}` })
  }
  const call = webhookToCall(body)
  if (call === 'invalid') return NextResponse.json({ error: 'invalid_payload' }, { status: 400 })
  if (call === null || !isOurs(call.reference))
    return NextResponse.json({ ok: true, outcome: 'ignored' })
  try {
    const outcome = await applyPaymentEvent(call)
    return NextResponse.json({ ok: true, outcome })
  } catch (e) {
    logger.error('paystack webhook processing failed', { err: String(e) })
    return NextResponse.json({ error: 'processing_failed' }, { status: 500 })
  }
}
