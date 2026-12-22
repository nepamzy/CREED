'use server'

import { cookies } from 'next/headers'
import { refresh } from 'next/cache'
import { z } from 'zod'
import { friendlyDbError } from '@/lib/db-errors'
import { createSupabaseServerClient, SESSION_COOKIE_OPTIONS } from '@/lib/supabase/server'
import { AREA_COOKIE } from '@/server/modules/location/areas'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { checkAccess } from '@/server/modules/identity-and-access/guard'
import { listAreas } from './queries'

const uuid = z.uuid()

/** Remembers the area this visitor shops from, so every price shows its delivery. An empty value forgets it. */
export async function chooseAreaAction(area: string | null): Promise<void> {
  const store = await cookies()
  if (area && (await listAreas()).some((a) => a.id === area))
    store.set(AREA_COOKIE, area, { ...SESSION_COOKIE_OPTIONS, maxAge: 60 * 60 * 24 * 365 })
  else store.delete(AREA_COOKIE)
  refresh()
}

/** `signIn` tells the page to send a visitor to the sign-in page first. */
export type Toggle =
  { ok: true; on: boolean; count?: number } | { ok: false; signIn?: boolean; error?: string }

async function asCustomer(what: string): Promise<{ userId: string } | { result: Toggle }> {
  const { who, decision } = await checkAccess({ roles: ['customer'], aal: 'aal2' })
  if (!decision.allow)
    return {
      result:
        decision.action === 'forbidden' || decision.action === 'go-home'
          ? { ok: false, error: 'Only customer accounts can do this.' }
          : { ok: false, signIn: true },
    }
  if (!(await rateLimit(`${what}:${who.userId}`, 600, 80)))
    return { result: { ok: false, error: 'Too many changes. Please wait a moment.' } }
  return { userId: who.userId! }
}

/** Saves an item, or takes it off the saved list. */
export async function toggleSavedAction(product: string): Promise<Toggle> {
  if (!uuid.safeParse(product).success) return { ok: false, error: 'That item was not found.' }
  const me = await asCustomer('wish')
  if ('result' in me) return me.result
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('wishlist_toggle', { p_product: product })
  if (error) return { ok: false, error: friendlyDbError(error, 'Could not save this item.') }
  return { ok: true, on: data === true }
}

/** Follows a shop, or stops following it. Followers hear about its new items and deals. */
export async function toggleFollowAction(vendor: string): Promise<Toggle> {
  if (!uuid.safeParse(vendor).success) return { ok: false, error: 'That shop was not found.' }
  const me = await asCustomer('follow')
  if ('result' in me) return me.result
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('shop_follow_toggle', { p_vendor: vendor })
  if (error) return { ok: false, error: friendlyDbError(error, 'Could not follow this shop.') }
  const r = data as { following: boolean; followers: number }
  return { ok: true, on: r.following, count: r.followers }
}
