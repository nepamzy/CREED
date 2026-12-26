import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export type ShopPremises = {
  address: string
  shop_number: string
  percent: number
  approved_at: string | null
}

/** For the shop's own people and Creed's team; the database says no to everybody else. */
export async function shopPremises(vendor: string): Promise<ShopPremises | null> {
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('shop_premises', { p_vendor: vendor })
  return error ? null : (data as ShopPremises | null)
}

/** The percent of each of these shops that may be paid before delivery. Shops that may not are left out. */
export async function checkoutUpfront(vendors: string[]): Promise<Record<string, number>> {
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('checkout_upfront', { p_vendors: vendors })
  return error ? {} : ((data ?? {}) as Record<string, number>)
}
