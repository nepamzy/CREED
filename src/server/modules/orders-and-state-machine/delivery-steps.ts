import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export type DeliverySteps = {
  /** Set when the person asking is the one who has to call the customer. */
  caller: 'rider' | 'shop' | null
  called: boolean
  packed: boolean
  handover: boolean
}

export async function deliverySteps(orderId: string): Promise<DeliverySteps | null> {
  const sb = await createSupabaseServerClient()
  const { data } = await sb.rpc('delivery_steps', { p_order: orderId })
  return (data as DeliverySteps | null) ?? null
}
