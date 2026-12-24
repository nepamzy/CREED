import 'server-only'
import { cache } from 'react'
import { bagCount } from '@/lib/bag'
import { createSupabasePublicClient } from '@/lib/supabase/public'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadMe } from '@/server/modules/identity-and-access/guard'
import { experienceOf } from '@/server/modules/identity-and-access/policy'
import { learnRoads } from '@/server/modules/location/ways'
import { readBag } from './bag-cookie'
import type { Cart, Checkout, CheckoutChoices } from './types'

/** Visitors and customers have a cart. Shops, riders and staff do not. */
export const cartOwner = cache(async (): Promise<'visitor' | 'customer' | null> => {
  const { who } = await loadMe()
  if (!who.authenticated) return 'visitor'
  return who.roles.includes('customer') && ['customer', 'admin'].includes(experienceOf(who))
    ? 'customer'
    : null
})

export async function checkoutPreview(c: CheckoutChoices): Promise<Checkout | null> {
  if (c.address) {
    const { who } = await loadMe()
    if (who.userId) await learnRoads(who.userId, c.address)
  }
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('checkout_preview', {
    p_choices: c.fulfilment,
    p_address: c.address,
    p_pod: c.payAtDoor,
    p_promo: c.promo,
    p_credit: c.useCredit,
  })
  return error ? null : (data as Checkout)
}

const EMPTY: Cart = { empty: true, groups: [], pieces: 0, goods_kobo: 0, regular_kobo: 0 }

/** What is in the cart right now, with today's prices. Null when it could not be read. */
export async function getCart(): Promise<Cart | null> {
  const owner = await cartOwner()
  if (!owner) return EMPTY
  if (owner === 'customer')
    return checkoutPreview({
      fulfilment: {},
      address: null,
      payAtDoor: false,
      promo: null,
      useCredit: false,
    })
  const lines = await readBag()
  if (lines.length === 0) return EMPTY
  const { data, error } = await createSupabasePublicClient().rpc('price_guest_cart', {
    p_items: lines,
  })
  return error ? null : (data as Cart)
}

/** Pieces in the cart, for the number on the bag. Cheap: it runs on every page. */
export const cartCount = cache(async (): Promise<number> => {
  const owner = await cartOwner()
  if (!owner) return 0
  if (owner === 'visitor') return bagCount(await readBag())
  return (await loadMe()).cart
})
