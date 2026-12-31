import 'server-only'
import { createSupabaseServiceClient } from '@/lib/supabase/service'

export type PaymentView = {
  pay_at_door: boolean
  paid: boolean
  paid_at: string | null
  /** what can be paid now: the delivery fee on the way, else what is left */
  amount_kobo: number
  total_kobo: number
  fee_kobo: number
  fee_paid: boolean
  /** the part the customer chose to pay before the shop gets the order */
  upfront_kobo?: number | null
  can_pay_now: boolean
  /** Paystack's charge on top of the amount, shown before the customer is sent to pay. */
  charge_kobo?: number
  checkout_id?: string | null
  is_food?: boolean
  unpaid_siblings?: number
} | null
