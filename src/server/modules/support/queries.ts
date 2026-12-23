import 'server-only'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { answer } from '@/server/modules/shared/answer'

export type ItemBalance = {
  id: string
  name: string
  bought: number
  unit_price_kobo: number
  refund_left: number
  return_left: number
}
export type MyRefund = {
  id: string
  amount_kobo: number
  status: string
  reason: string
  decision_reason: string | null
  provider_mode: 'none' | 'fake' | 'paystack_test' | 'paystack_live'
  created_at: string
}
export type StaffRefund = MyRefund & {
  order_id: string
  order_number: string
  source: string
  own_request: boolean
  items: { name: string; quantity: number; amount_kobo: number }[]
  events: { action: string; to: string | null; note: string | null; at: string }[]
}
export type ReturnRow = {
  id: string
  order_id: string
  order_number: string
  status: string
  reason: string
  decision_reason: string | null
  vendor_condition: string | null
  created_at: string
  return_rule: string
  items: { name: string; quantity: number }[]
}
export type CaseSummary = {
  id: string
  case_no: string
  order_number: string
  case_type: string
  status: string
  created_at: string
  role?: string
  decision?: string | null
  assigned_to_me?: boolean
}
export type CaseView = {
  id: string
  case_no: string
  viewer: 'customer' | 'vendor' | 'rider' | 'support'
  order_id: string
  order_number: string
  case_type: string
  status: string
  created_at: string
  description: string | null
  decision: string | null
  decision_reason: string | null
  statements: { party: string; body: string; visibility: string; at: string }[]
  timeline: { action: string; to: string | null; at: string }[]
  order_progress: { status: string; at: string }[]
}

const uuid = z.uuid()
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const sb = await createSupabaseServerClient()
  return answer<T>(await sb.rpc(fn, args), fn)
}

export const getItemBalances = (order: string) =>
  uuid.safeParse(order).success
    ? rpc<ItemBalance[]>('my_order_item_balances', { p_order: order })
    : null
export const getMyOrderRefunds = (order: string) =>
  uuid.safeParse(order).success
    ? rpc<{ refundable_kobo: number; refunds: MyRefund[] }>('my_order_refunds', { p_order: order })
    : null
export const listReturns = async (order?: string) =>
  (await rpc<ReturnRow[]>('list_returns', { p_order: order ?? null })) ?? []
export const listMyCases = async () => (await rpc<CaseSummary[]>('list_my_cases')) ?? []
export const getCase = (id: string) =>
  uuid.safeParse(id).success ? rpc<CaseView>('get_case', { p_case: id }) : null
export const STAFF_PAGE = 25
export const staffListCases = async (status?: string, page = 1, search?: string) =>
  (await rpc<CaseSummary[]>('staff_list_cases', {
    p_status: status ?? null,
    p_limit: STAFF_PAGE,
    p_offset: (page - 1) * STAFF_PAGE,
    p_search: search || null,
  })) ?? []
/** Everything staff need to answer a report, in one read. */
export type CaseBundle = {
  case: {
    id: string
    case_no: string
    type: string
    status: string
    description: string
    decision: string | null
    decision_reason: string | null
    reporter: string
  }
  order: {
    id: string
    number: string
    status: string
    fulfilment: 'pickup' | 'delivery'
    vendor: string
    total_kobo: number
    placed_at: string
  }
  items: { id: string; name: string; quantity: number; unit_price_kobo: number }[]
  payment: { received_kobo: number; refunded_kobo: number; refundable_kobo: number }
  order_timeline: { to: string; at: string; reason: string | null }[]
  assignments: {
    no: number
    status: string
    rider: string | null
    arrival_detected_at: string | null
    completed_at: string | null
    release_reason: string | null
  }[]
  delivery_proof: {
    kind: string
    method: string
    recipient: string
    completed_at: string
    arrival_detected_at: string | null
  } | null
  rider_issues: { reason: string; note: string | null; status: string; at: string }[]
  statements: { party: string; visibility: string; body: string; at: string }[]
  refunds: { id: string; amount_kobo: number; status: string }[]
  other_cases: { case_no: string; type: string; status: string }[]
}
export const staffCaseBundle = (id: string) =>
  uuid.safeParse(id).success ? rpc<CaseBundle>('staff_case_bundle', { p_case: id }) : null
export const staffListRefunds = async (status?: string, page = 1, search?: string) =>
  (await rpc<StaffRefund[]>('staff_list_refunds', {
    p_status: status ?? null,
    p_limit: STAFF_PAGE,
    p_offset: (page - 1) * STAFF_PAGE,
    p_search: search || null,
  })) ?? []
