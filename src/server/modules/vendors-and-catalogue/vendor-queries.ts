import 'server-only'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { answer } from '@/server/modules/shared/answer'
import type { MyVendor } from './types'

export const getMyVendor = cache(async (): Promise<MyVendor | null> => {
  const sb = await createSupabaseServerClient()
  return answer<MyVendor>(await sb.rpc('my_vendor'), 'my_vendor')
})

export type ProductRow = {
  id: string
  name: string
  description: string | null
  section: string | null
  price_kobo: number
  is_available: boolean
  stock_quantity: number | null
  status: 'active' | 'archived'
}
export type EditableProduct = ProductRow & {
  groups: {
    id: string
    name: string
    min: number
    max: number
    options: { name: string; price: string; available: boolean }[]
  }[]
}

export type VendorRiderRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  /** only while the code is unused */
  code: string | null
  linked: boolean
}

export type RiderTeamMember = {
  id: string
  rider_id: string
  name: string
  phone: string | null
  on_shift: boolean
  lat: number | null
  lng: number | null
  age_seconds: number | null
}
/** The shop's own riders, who is on shift, and where each last was. */
export async function listRiderTeam(vendorId: string): Promise<RiderTeamMember[]> {
  const sb = await createSupabaseServerClient()
  return (
    answer<RiderTeamMember[]>(
      await sb.rpc('vendor_rider_locations', { p_vendor: vendorId }),
      'vendor_rider_locations',
    ) ?? []
  )
}
export async function activeRiderCodes(
  vendorId: string,
): Promise<{ code: string; expires_at: string }[]> {
  const sb = await createSupabaseServerClient()
  return (
    answer<{ code: string; expires_at: string }[]>(
      await sb.rpc('vendor_rider_codes_active', { p_vendor: vendorId }),
      'vendor_rider_codes_active',
    ) ?? []
  )
}

export type DeliveryRider = { rider_id: string | null; has_bank: boolean; splitting: boolean }
/** Who receives the delivery money when a customer pays, and whether that rider can be paid. */
export async function deliveryRider(vendorId: string): Promise<DeliveryRider | null> {
  const sb = await createSupabaseServerClient()
  return answer<DeliveryRider>(
    await sb.rpc('vendor_delivery_rider', { p_vendor: vendorId }),
    'vendor_delivery_rider',
  )
}
