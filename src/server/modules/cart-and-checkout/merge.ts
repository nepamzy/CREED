import 'server-only'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { readBag, writeBag } from './bag-cookie'

/**
 * Pours a visitor's cart into their account the moment they sign in. Runs only in server actions and route handlers (it clears the
 * cookie). If the database refuses, the cookie stays, so nothing the person chose is lost.
 */
export async function pourBagIntoCart(): Promise<void> {
  const lines = await readBag()
  if (lines.length === 0) return
  const { error } = await (await createSupabaseServerClient()).rpc('cart_merge', { p_items: lines })
  if (error) logger.warn('visitor cart not merged', { code: error.code })
  else await writeBag([])
}
