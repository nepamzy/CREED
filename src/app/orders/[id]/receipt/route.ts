import { checkAccess } from '@/server/modules/identity-and-access/guard'
import {
  getHandoverEvidence,
  getOrder,
  staffHandoverEvidence,
} from '@/server/modules/orders-and-state-machine/queries'
import { paystackIsLive } from '@/lib/env'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import {
  buildReceiptPdf,
  type ReceiptPayment,
} from '@/server/modules/orders-and-state-machine/receipt'
import type { PaymentView } from '@/server/modules/payments/pay-on-delivery'
import { getMyOrderRefunds } from '@/server/modules/support/queries'

export const dynamic = 'force-dynamic'

/**
 * The payments of an order, read with the person's own rights, so a shop or a rider gets none. Only then is Paystack's charge
 * looked up, which lies with the whole payment.
 */
async function paymentsOf(orderId: string): Promise<ReceiptPayment[]> {
  const sb = await createSupabaseServerClient()
  const { data } = await sb
    .from('payment_transactions')
    .select('reference, amount_kobo, succeeded_at, created_at, group_id')
    .eq('order_id', orderId)
    .eq('status', 'succeeded')
    .order('succeeded_at')
  if (!data?.length) return []
  const ids = data.flatMap((t) => (t.group_id ? [t.group_id as string] : []))
  const groups = ids.length
    ? (
        await createSupabaseServiceClient()
          .from('payment_groups')
          .select('id, items_kobo, fee_kobo')
          .in('id', ids)
      ).data
    : null
  return data.map((t) => {
    const g = groups?.find((x) => x.id === t.group_id)
    return {
      reference: t.reference,
      at: t.succeeded_at ?? t.created_at,
      amount_kobo: t.amount_kobo,
      charge_kobo: g && g.items_kobo === t.amount_kobo ? g.fee_kobo : null,
    }
  })
}

/** PDF receipt. Route handlers sit outside layouts, so this checks access itself; RLS decides which order is visible. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { decision, who } = await checkAccess({ aal: 'aal2' })
  if (!decision.allow) return new Response('Sign in required', { status: 401 })
  const found = await getOrder((await ctx.params).id)
  if (!found) return new Response('Not found', { status: 404 })
  const { order, items } = found
  const team = who.roles.some((r) => r === 'platform_admin' || r === 'support_agent')
  const [ev, refunds, pay, payments] = await Promise.all([
    // one's own order first; the team's look at somebody else's is written down
    getHandoverEvidence(order.id).then((own) =>
      own || !team ? own : staffHandoverEvidence(order.id),
    ),
    getMyOrderRefunds(order.id),
    createSupabaseServerClient().then((sb) => sb.rpc('order_payment_view', { p_order: order.id })),
    paymentsOf(order.id),
  ])
  const paidAt = (pay.data as PaymentView)?.paid_at ?? null
  // nothing was bought yet, or it was stopped before anybody paid
  if (order.status === 'PENDING_PAYMENT' || (order.status === 'CANCELLED' && !paidAt))
    return new Response('No receipt for this order', { status: 404 })
  const evidence = ev
    ? {
        recipient: ev.recipient_name,
        completedAt: ev.completed_at,
        signaturePng: ev.signature_png
          ? Uint8Array.from(Buffer.from(ev.signature_png.replace(/^\\x/, ''), 'hex'))
          : null,
        method: ev.capture_method,
        typedText: ev.typed_text,
        arrivalAt: ev.arrival_detected_at,
      }
    : null
  const pdf = await buildReceiptPdf({
    order,
    items,
    // with only the delivery fee in, the receipt does not say the order is paid
    paidAt: (pay.data as PaymentView)?.paid || order.status === 'CANCELLED' ? paidAt : null,
    payments,
    back: refunds?.refunds.filter((r) => r.status === 'succeeded').reverse(),
    evidence,
    rehearsal: !paystackIsLive(),
  })
  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${order.order_number}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
