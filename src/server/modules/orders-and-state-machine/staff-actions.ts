'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'
import { formatNaira } from '@/lib/money'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { startAutoRefund } from '@/server/modules/refunds/auto'
import { sendMoneyBack } from '@/server/modules/refunds/staff'
import {
  dbFailed,
  done,
  failed,
  gate,
  nairaToKobo,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

const uuid = z.uuid()
const isId = (v: string) => uuid.safeParse(v).success
const MONEY: AccessRequirement = { roles: ['platform_admin', 'finance_admin'], aal: 'aal2' }
const OPS: AccessRequirement = { roles: ['platform_admin', 'support_agent'], aal: 'aal2' }
const ADMIN: AccessRequirement = { roles: ['platform_admin'], aal: 'aal2' }

/** `take_<item id>` holds how many pieces the money goes back for. */
function pieces(fd: FormData): { order_item_id: string; quantity: number }[] {
  const rows: { order_item_id: string; quantity: number }[] = []
  for (const key of fd.keys()) {
    if (!key.startsWith('take_')) continue
    const id = key.slice(5)
    const n = Number(text(fd, key, 4))
    if (isId(id) && Number.isInteger(n) && n > 0) rows.push({ order_item_id: id, quantity: n })
  }
  return rows
}

export async function sendMoneyBackAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(MONEY)
  if ('state' in g) return g.state
  const orderId = text(fd, 'orderId', 40)
  if (!isId(orderId)) return failed('That order was not found.')
  const how = text(fd, 'how', 10)
  const items = how === 'items' ? pieces(fd) : null
  if (items && items.length === 0) return failed('Choose what the money is for.', 'items')
  const amountKobo = how === 'amount' ? nairaToKobo(text(fd, 'amount', 20)) : null
  if (how === 'amount' && (amountKobo === null || amountKobo <= 0))
    return failed('Enter an amount in naira, like 1500.', 'amount')
  const reason = text(fd, 'reason', 300)
  if (reason.length < 5) return failed('Say why in a few words.', 'reason')
  if (!(await rateLimit(`money-back:${g.who.userId}`, 3600, 40)))
    return failed('That is a lot of refunds in one hour. Please wait a little.')
  const caseId = text(fd, 'caseId', 40)
  const r = await sendMoneyBack({
    orderId,
    items,
    amountKobo,
    carriedBy: text(fd, 'carriedBy', 10) === 'creed' ? 'creed' : 'shop',
    reason,
    key: text(fd, 'key', 80),
    caseId: isId(caseId) ? caseId : null,
  })
  if (r.state === 'off')
    return failed('Paystack is not connected yet, so no money can be sent back from here.')
  if (r.state === 'refused') {
    // the refusal undid everything that was written with it, so the guard is told from here
    if (r.error?.message === 'refund_day_limit')
      await createSupabaseServiceClient().rpc('guard_refund_limit', {
        p_user: g.who.userId,
        p_order: orderId,
      })
    return dbFailed(r.error, 'The money could not be sent back.')
  }
  refresh()
  if (r.state === 'failed')
    return failed(
      `Paystack did not send it${r.why ? `: ${r.why}` : ''}. Nothing left your account, so you can try again.`,
    )
  if (r.state === 'no_answer')
    return failed(
      `Paystack did not answer, so we do not know if ${formatNaira(r.kobo)} left. Look at Refunds in your Paystack account, then record what you see under the refund on this page.`,
    )
  if (r.state === 'needs_account')
    return failed(
      `Paystack does not know where to send ${formatNaira(r.kobo)}. Ask the customer for their account number, open Refunds in Paystack, choose this refund and type it there.`,
    )
  if (r.state === 'sent_before') return done('This was sent already. It was not sent twice.')
  notifyAdmin({ type: 'refund_requested', orderId, by: 'finance' })
  return done(
    r.state === 'sent'
      ? `${formatNaira(r.kobo)} went back to the customer.`
      : `${formatNaira(r.kobo)} is on its way back. Paystack usually needs a few working days.`,
  )
}

export async function stopOrderAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(OPS)
  if ('state' in g) return g.state
  const orderId = text(fd, 'orderId', 40)
  if (!isId(orderId)) return failed('That order was not found.')
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('staff_cancel_order', {
    p_order: orderId,
    p_reason: text(fd, 'reason', 200),
  })
  if (error) return dbFailed(error, 'This order cannot be stopped any more.')
  const paid = Number((data as { received_kobo: number } | null)?.received_kobo ?? 0)
  const back = paid > 0 ? await startAutoRefund(orderId) : null
  refresh()
  if (!back) return done('The order is stopped. Nothing had been paid for it.')
  // part of the money may have gone back before: say what goes back now
  const { data: money } = await sb
    .from('refunds')
    .select('amount_kobo, source')
    .eq('order_id', orderId)
    .eq('source', 'auto')
    .order('created_at', { ascending: false })
    .limit(1)
  const now = formatNaira(Number(money?.[0]?.amount_kobo ?? paid))
  if (back === 'refunded') return done(`The order is stopped and ${now} went back to the customer.`)
  if (back === 'failed' || back === 'unavailable')
    return done(
      `The order is stopped, but the money did not go back. Use “Send money back” on this page.`,
    )
  return done(`The order is stopped and ${now} is on its way back to the customer.`)
}

export async function finishOrderAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const orderId = text(fd, 'orderId', 40)
  if (!isId(orderId)) return failed('That order was not found.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('staff_finish_order', {
    p_order: orderId,
    p_reason: text(fd, 'reason', 200),
  })
  if (error) return dbFailed(error, 'This order cannot be finished from here.')
  refresh()
  return done('The order is finished. The shop and the rider have their money on their balance.')
}
