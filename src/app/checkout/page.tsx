import { HERE } from '@/lib/places'
import { checkoutUpfront } from '@/server/modules/vendors-and-catalogue/premises'
import { randomUUID } from 'node:crypto'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { CheckoutForm } from '@/components/shop/checkout-form'
import { ErrorState } from '@/components/ui/states'
import { mockPaymentsAllowed, paystackConfig } from '@/lib/env'
import { readBag } from '@/server/modules/cart-and-checkout/bag-cookie'
import { orderingOpen } from '@/server/modules/cart-and-checkout/ordering'
import { checkoutPreview, getCart } from '@/server/modules/cart-and-checkout/queries'
import type { CheckoutChoices } from '@/server/modules/cart-and-checkout/types'
import { listAddresses } from '@/server/modules/customer/addresses'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { hasSignature } from '@/server/modules/identity-and-access/identity'
import { currentArea } from '@/server/modules/location/areas'
import { listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'Checkout', robots: { index: false } }

const failed = (
  <ErrorState title="We could not load checkout">
    Your cart is safe. Check your connection and try again.
  </ErrorState>
)

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ merged?: string }>
}) {
  const { merged } = await searchParams
  if (!merged && (await readBag()).length > 0) redirect('/cart/merge?next=/checkout')
  const who = await loadPrincipal()
  const [cart, addresses, areas, area, signature, open] = await Promise.all([
    getCart(),
    listAddresses(),
    listAreas(),
    currentArea(),
    hasSignature(who.userId!),
    orderingOpen(),
  ])
  if (!cart) return failed
  if (cart.empty) redirect('/cart')
  // the usual address first; if the visitor was looking at another area, an address there
  // a place kept by "Use my location" is where they were then, so it is never chosen for them
  const saved = addresses.filter((a) => a.label !== HERE)
  const address =
    saved.find((a) => a.is_default && a.area_active && (!area || a.area_id === area.id)) ??
    saved.find((a) => a.area_active && a.area_id === area?.id) ??
    saved.find((a) => a.is_default) ??
    saved[0]
  const start: CheckoutChoices = {
    fulfilment: Object.fromEntries(cart.groups.map((g) => [g.vendor_id, 'delivery' as const])),
    address: address?.id ?? null,
    payAtDoor: true,
    promo: null,
    useCredit: true,
  }
  const bill = await checkoutPreview(start)
  if (!bill || bill.empty) return failed
  const upfront = await checkoutUpfront(cart.groups.map((g) => g.vendor_id))
  return (
    <>
      <h1 className="mb-6 text-2xl font-bold sm:text-3xl">Checkout</h1>
      {/* The key is made for this visit: sending the form twice gives back the same orders, never two. */}
      <CheckoutForm
        initial={bill}
        upfront={upfront}
        start={start}
        addresses={addresses}
        areas={areas}
        areaId={area?.id ?? null}
        idempotencyKey={`co-${randomUUID()}`}
        needsSignature={!signature}
        // administrators may place test orders while ordering is paused (the database allows the same)
        closed={!open && !who.roles.includes('platform_admin')}
        canPayOnline={Boolean(paystackConfig()) || mockPaymentsAllowed()}
        mapKey={process.env.ARCGIS_API_KEY ?? null}
      />
    </>
  )
}
