import { checkAccess } from '@/server/modules/identity-and-access/guard'
import {
  getHandoverEvidence,
  getOrder,
  staffHandoverEvidence,
} from '@/server/modules/orders-and-state-machine/queries'
import { paystackIsLive } from '@/lib/env'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { buildReceiptPdf } from '@/server/modules/orders-and-state-machine/receipt'
import type { PaymentView } from '@/server/modules/payments/pay-on-delivery'
import { getMyOrderRefunds } from '@/server/modules/support/queries'

export const dynamic = 'force-dynamic'

/** PDF receipt. Route handlers sit outside layouts, so this checks access itself; RLS decides which order is visible. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { decision, who } = await checkAccess({ aal: 'aal2' })
  if (!decision.allow) return new Response('Sign in required', { status: 401 })
  const found = await getOrder((await ctx.params).id)
  if (!found) return new Response('Not found', { status: 404 })
  const { order, items } = found
  const team = who.roles.some((r) => r === 'platform_admin' || r === 'support_agent')
  const [ev, refunds, pay] = await Promise.all([
    team ? staffHandoverEvidence(order.id) : getHandoverEvidence(order.id),
    getMyOrderRefunds(order.id),
    createSupabaseServerClient().then((sb) => sb.rpc('order_payment_view', { p_order: order.id })),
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
