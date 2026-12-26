import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export type ShopPremises = {
  address: string
  shop_number: string
  percent: number
  approved_at: string | null
  /** pay on delivery is not offered for this shop */
  only: boolean
}

export type Upfront = { percent: number; only: boolean }

/** For the shop's own people and Creed's team; the database says no to everybody else. */
export async function shopPremises(vendor: string): Promise<ShopPremises | null> {
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('shop_premises', { p_vendor: vendor })
  return error ? null : (data as ShopPremises | null)
}

/** What each of these shops asks for before delivery. Shops that may not are left out. */
export async function checkoutUpfront(vendors: string[]): Promise<Record<string, Upfront>> {
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('checkout_upfront', { p_vendors: vendors })
  return error ? {} : ((data ?? {}) as Record<string, Upfront>)
}
