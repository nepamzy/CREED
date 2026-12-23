'use server'

import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { refresh, revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import {
  dbFailed,
  done,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

const uuid = z.uuid()
const CUSTOMER: AccessRequirement = { roles: ['customer'], aal: 'aal2' }
const SUPPORT: AccessRequirement = { roles: ['platform_admin', 'support_agent'], aal: 'aal2' }
const FINANCE: AccessRequirement = { roles: ['platform_admin', 'finance_admin'], aal: 'aal2' }
const ANY_USER: AccessRequirement = { aal: 'aal2' }

type Line = { order_item_id: string; quantity: number }
/** Reads `item_<id>` checkboxes with a matching `qty_<id>` number. Quantities are only a REQUEST; the database enforces limits. */
function parseLines(fd: FormData): Line[] {
  const lines: Line[] = []
  for (const [k] of fd.entries()) {
    if (!k.startsWith('item_')) continue
    const id = k.slice(5)
    const q = Number(text(fd, `qty_${id}`, 4))
    if (uuid.safeParse(id).success && Number.isInteger(q) && q >= 1 && q <= 100)
      lines.push({ order_item_id: id, quantity: q })
  }
  return lines
}

export async function requestReturnAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const order = text(fd, 'orderId', 40)
  if (!uuid.safeParse(order).success) return failed('That order was not found.')
  const g = await gate(CUSTOMER)
  if ('state' in g) return g.state
  const lines = parseLines(fd)
  if (lines.length === 0) return failed('Choose at least one item to return.')
  if (!(await rateLimit(`return-request:${g.who.userId}`, 3600, 20)))
    return failed('Too many requests. Please try again later.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('customer_request_return', {
    p_order: order,
    p_items: lines,
    p_reason: text(fd, 'reason', 500),
    p_key: text(fd, 'key', 80),
  })
  if (error)
    return dbFailed(error, 'The return request could not be sent. Check the details and try again.')
  notifyAdmin({ type: 'return_requested', orderId: order })
  revalidatePath(`/orders/${order}/help`)
  return done('Sent. We answer here and in your notifications.')
}

export async function openCaseAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const order = text(fd, 'orderId', 40)
  if (!uuid.safeParse(order).success) return failed('That order was not found.')
  const g = await gate(CUSTOMER)
  if ('state' in g) return g.state
  if (!(await rateLimit(`case-open:${g.who.userId}`, 3600, 20)))
    return failed('Too many reports. Please try again later.')
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('open_support_case', {
    p_order: order,
    p_type: text(fd, 'type', 30),
    p_description: text(fd, 'description', 1000),
    p_key: text(fd, 'key', 80),
  })
  if (error)
    return dbFailed(
      error,
      'Your report could not be sent. Choose what went wrong and describe it in a few words.',
    )
  revalidatePath(`/orders/${order}/help`)
  revalidatePath('/cases')
  const r = data as { case_no: string; replayed: boolean }
  if (!r.replayed)
    notifyAdmin({ type: 'support_case', caseNo: r.case_no, kind: text(fd, 'type', 30) })
  return done(
    `${r.replayed ? 'You already reported this' : 'Your report was received'}: ${r.case_no}. Support will look at it and you can follow it under Reports.`,
  )
}

export async function addStatementAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'caseId', 40)
  if (!uuid.safeParse(id).success) return failed('That report was not found.')
  const g = await gate(ANY_USER)
  if ('state' in g) return g.state
  if (!(await rateLimit(`case-say:${g.who.userId}`, 600, 20)))
    return failed('That is a lot of messages. Please wait ten minutes.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('case_add_statement', {
    p_case: id,
    p_body: text(fd, 'body', 1000),
    p_internal: text(fd, 'internal', 5) === 'on',
  })
  if (error) return dbFailed(error, 'It could not be sent. Write a few words about what happened.')
  refresh()
  return done('Sent.')
}

// ---------------------------------------------------------------------------------------------
// Staff: a refund that Paystack never answered
// ---------------------------------------------------------------------------------------------
export async function refundReconcileAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'refundId', 40)
  const resolution = text(fd, 'resolution', 10)
  if (!uuid.safeParse(id).success || !['succeeded', 'failed'].includes(resolution))
    return failed('Choose what you saw in Paystack.')
  const g = await gate(FINANCE)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('refund_reconcile', {
    p_refund: id,
    p_resolution: resolution,
    p_provider_ref: text(fd, 'ref', 100) || null,
    p_note: text(fd, 'note', 300),
  })
  if (error) return dbFailed(error, 'This refund has its answer already. Reload the page.')
  refresh()
  return done('Saved.')
}

// ---------------------------------------------------------------------------------------------
// Staff: cases and returns
// ---------------------------------------------------------------------------------------------
const caseId = (fd: FormData) => {
  const id = text(fd, 'caseId', 40)
  return uuid.safeParse(id).success ? id : null
}
async function caseRpc(
  fn: string,
  args: Record<string, unknown>,
  ok: string,
): Promise<ActionState> {
  const g = await gate(SUPPORT)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc(fn, args)
  if (error) return dbFailed(error, 'This report has moved on. Reload the page to see where it is.')
  refresh()
  return done(ok)
}

export async function caseStartReviewAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = caseId(fd)
  if (!id) return failed('That report was not found.')
  return caseRpc('case_start_review', { p_case: id }, 'You are looking into it now.')
}
export async function caseDecideAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = caseId(fd)
  if (!id) return failed('That report was not found.')
  const decision = text(fd, 'decision', 20)
  const items = parseLines(fd)
  return caseRpc(
    'case_decide',
    {
      p_case: id,
      p_decision: decision,
      p_reason: text(fd, 'reason', 1000),
      p_items: items.length ? items : null,
    },
    'The customer has been told.',
  )
}
export async function caseCloseAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = caseId(fd)
  if (!id) return failed('That report was not found.')
  return caseRpc(
    'case_close',
    { p_case: id, p_note: text(fd, 'note', 300) || null },
    'The report is closed.',
  )
}
export async function returnDecideAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'returnId', 40)
  const decision = text(fd, 'decision', 10)
  if (!uuid.safeParse(id).success || !['approve', 'reject'].includes(decision))
    return failed('That request was not valid.')
  const g = await gate(SUPPORT)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('staff_decide_return', {
    p_return: id,
    p_decision: decision,
    p_reason: text(fd, 'reason', 500),
  })
  if (error) return dbFailed(error, 'This return has its answer already. Reload the page.')
  refresh()
  return done(
    decision === 'approve'
      ? 'The customer can take it back now. Send the money back when the shop has it.'
      : 'The customer has been told that it cannot be returned.',
  )
}
export async function opsExceptionAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const order = text(fd, 'orderId', 40)
  if (!uuid.safeParse(order).success) return failed('That order was not found.')
  const g = await gate(SUPPORT)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('ops_handle_delivery_exception', {
    p_order: order,
    p_reason: text(fd, 'reason', 500),
  })
  if (error) return dbFailed(error, 'This only works while a rider has the parcel.')
  refresh()
  return done(
    `The delivery is stopped and report ${(data as { case_no: string }).case_no} is open. Now send the money back, or finish the order if it did arrive.`,
  )
}

// ---------------------------------------------------------------------------------------------
// Shop: confirm a returned item arrived
// ---------------------------------------------------------------------------------------------
export async function confirmReturnReceivedAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const id = text(fd, 'returnId', 40)
  if (!uuid.safeParse(id).success) return failed('That return was not found.')
  const g = await gate({ roles: ['vendor_owner', 'vendor_staff'], aal: 'aal2' })
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('vendor_confirm_return_received', {
    p_return: id,
    p_condition: text(fd, 'condition', 300),
  })
  if (error) return dbFailed(error, 'Describe the condition of the item in a few words.')
  revalidatePath('/vendor/returns')
  return done('Thank you. The return is recorded as received.')
}
