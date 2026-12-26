import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { decryptField } from '@/server/security/field-crypto'

export type Call = { who: string; phone: string }

/** Who this person may call about a delivery that is on its way. Empty before it sets off and after it is handed over. */
export async function deliveryCalls(orderId: string): Promise<Call[]> {
  const sb = await createSupabaseServerClient()
  const { data } = await sb.rpc('delivery_contacts', { p_order: orderId })
  const c = data as null | {
    shop?: { name: string; phone: string | null }
    rider?: { name: string; phone: string | null } | null
    customer?: { name: string | null; phone_cipher: string } | null
  }
  if (!c) return []
  const calls: Call[] = []
  if (c.rider?.phone) calls.push({ who: `${c.rider.name}, the rider`, phone: c.rider.phone })
  if (c.shop?.phone) calls.push({ who: c.shop.name, phone: c.shop.phone })
  if (c.customer) {
    try {
      const phone = decryptField(c.customer.phone_cipher)
      calls.push({ who: c.customer.name ?? 'the customer', phone })
    } catch {
      // a number that cannot be read is left out
    }
  }
  return calls
}
