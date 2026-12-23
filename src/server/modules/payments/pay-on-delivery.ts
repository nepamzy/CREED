import 'server-only'
import { createSupabaseServiceClient } from '@/lib/supabase/service'

export type PaymentView = {
  pay_at_door: boolean
  paid: boolean
  paid_at: string | null
  amount_kobo: number
  can_pay_now: boolean
  /** Paystack's charge on top of the amount, shown before the customer is sent to pay. */
  charge_kobo?: number
  checkout_id?: string | null
  is_food?: boolean
  unpaid_siblings?: number
} | null
