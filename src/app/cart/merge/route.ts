import { NextResponse, type NextRequest } from 'next/server'
import { siteUrl } from '@/lib/site'
import { safeNextPath } from '@/server/modules/identity-and-access/policy'
import { cartOwner } from '@/server/modules/cart-and-checkout/queries'
import { pourBagIntoCart } from '@/server/modules/cart-and-checkout/merge'
import { writeBag } from '@/server/modules/cart-and-checkout/bag-cookie'

export const dynamic = 'force-dynamic'

/** For someone who signed in while a visitor's cart was still in the cookie (for example in another tab). */
export async function GET(req: NextRequest) {
  const owner = await cartOwner()
  if (owner === 'customer') await pourBagIntoCart()
  if (owner === null) await writeBag([])
  const next = safeNextPath(req.nextUrl.searchParams.get('next'))
  // `merged` stops a second round when the cart could not be merged
  const to = new URL(next === '/' ? '/cart' : next, siteUrl())
  to.searchParams.set('merged', '1')
  return NextResponse.redirect(to, 303)
}
