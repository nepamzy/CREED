import 'server-only'
import { refresh } from 'next/cache'
import { forget, forgetNowAndThen } from '@/server/kept'
import { failed, gate, type ActionState } from '@/server/modules/shared/action-helpers'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { CATALOGUE_TAG, itemTag, PAGES_TAG, shopTag } from '@/server/modules/shop/queries'
import { getMyVendor } from './vendor-queries'
import type { MyVendor } from './types'

/** The shop the signed-in person works in. `owner` is for what only the owner may change; the database checks it again. */
export async function myShop(
  who: 'owner' | 'anyone' = 'anyone',
): Promise<{ shop: MyVendor; userId: string } | { state: ActionState }> {
  const g = await gate({
    roles: who === 'owner' ? ['vendor_owner'] : ['vendor_owner', 'vendor_staff'],
    aal: 'aal2',
  })
  if ('state' in g) return g
  // far more than a person can press; it stops a script from hammering the shop front
  if (!(await rateLimit(`shop-change:${g.who.userId}`, 600, 300)))
    return { state: failed('Too many changes. Please wait a few minutes.') }
  const shop = await getMyVendor()
  if (!shop) return { state: failed('Your shop was not found.') }
  if (shop.status === 'suspended')
    return { state: failed('Your shop is suspended, so nothing can be changed. Contact us.') }
  return { shop, userId: g.who.userId! }
}

/**
 * After a change customers can see: Creed forgets what it kept about it, and this page shows the new state. Name the items when only items
 * changed; without them it was the shop itself, which every one of its items shows.
 */
export function shopChanged(shop?: { slug: string }, ...items: string[]) {
  if (shop && items.length) forget(shopTag(shop.slug), ...items.map(itemTag))
  else forget(PAGES_TAG)
  forgetNowAndThen(CATALOGUE_TAG)
  refresh()
}

/** A photo the browser has already shrunk to a JPEG, the way the database wants it. */
export function jpegFrom(value: FormDataEntryValue | null, maxBytes: number): string | null {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(value ?? ''))
  if (!m) return null
  const buf = Buffer.from(m[1]!, 'base64')
  if (buf.length < 500 || buf.length > maxBytes || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  return `\\x${buf.toString('hex')}`
}
