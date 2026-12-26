import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { redirect } from 'next/navigation'
import { CartRow } from '@/components/shop/cart-row'
import { ProductRow } from '@/components/shop/product-tile'
import { SectionHead } from '@/components/shop/section-head'
import { ShopInitial } from '@/components/shop/shop-tile'
import { Alert } from '@/components/ui/alert'
import { ButtonLink } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Icon } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { lineKey } from '@/lib/bag'
import { describeProblem, type CheckoutProblem } from '@/lib/db-errors'
import { formatNaira } from '@/lib/money'
import { opensAt } from '@/lib/shop-text'
import { readBag } from '@/server/modules/cart-and-checkout/bag-cookie'
import { cancelOrderAction } from '@/server/modules/cart-and-checkout/actions'
import { cartOwner, getCart } from '@/server/modules/cart-and-checkout/queries'
import type { CartGroup, CartLine } from '@/server/modules/cart-and-checkout/types'
import { loadSession } from '@/server/modules/identity-and-access/session'
import { currentArea } from '@/server/modules/location/areas'
import { listOrders } from '@/server/modules/orders-and-state-machine/queries'
import { homeFeed, savedIds } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'Your cart', robots: { index: false } }

const about = (l: CartLine) => (p: CheckoutProblem) =>
  p.item_id ? p.item_id === l.item_id : p.product_id === l.product_id
const named = (p: CheckoutProblem) => Boolean(p.item_id ?? p.product_id)

/** How far this shop's part is from free delivery. */
function FreeDelivery({ g }: { g: CartGroup }) {
  if (g.free_over_kobo === null) return null
  const left = g.free_over_kobo - g.items_total_kobo
  if (left <= 0)
    return (
      <p className="mt-1 flex items-center gap-1.5 pb-3 font-semibold text-leaf-600">
        <Icon name="check" size={18} /> Free delivery from this shop
      </p>
    )
  return (
    <div className="pb-4 pt-1">
      <p>
        Add <b>{formatNaira(left)}</b> more for free delivery.{' '}
        <Link
          href={`/vendors/${g.vendor_slug}`}
          className="font-semibold text-brand-700 underline underline-offset-4"
        >
          See the shop
        </Link>
      </p>
      <progress
        value={g.items_total_kobo}
        max={g.free_over_kobo}
        aria-label="How close you are to free delivery"
        className="creed-progress mt-2"
      />
    </div>
  )
}

export default async function CartPage({
  searchParams,
}: {
  searchParams: Promise<{ gone?: string; merged?: string }>
}) {
  const { gone, merged } = await searchParams
  const owner = await cartOwner()
  // a cart filled before signing in goes into the account once
  if (owner === 'customer' && !merged && (await readBag()).length > 0)
    redirect('/cart/merge?next=/cart')
  if (!owner)
    return (
      <EmptyState title="Buying needs a customer account" icon="bag">
        This account runs a shop, delivers or looks after Creed. Sign out and use another email
        address to buy.
      </EmptyState>
    )
  const [cart, area] = await Promise.all([getCart(), currentArea()])
  if (!cart)
    return (
      <ErrorState title="We could not load your cart">
        What you chose is safe. Check your connection and try again.
      </ErrorState>
    )
  const me = await loadSession()
  const waiting =
    owner === 'customer' && me
      ? await listOrders({ customerId: me.userId, statuses: ['PENDING_PAYMENT'], limit: 3 })
      : []
  const unpaid = waiting.length > 0 && (
    <section aria-label="Waiting for payment" className="mb-6 rounded-[1.5rem] bg-warning-50 p-5">
      <h2 className="font-sans text-lg font-bold tracking-normal">Waiting for your payment</h2>
      <p className="text-muted">Not paid in time, or put back: the things return to your cart.</p>
      <ul className="mt-3 space-y-3">
        {waiting.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 font-semibold">
              {o.vendor_name}, {formatNaira(o.total_kobo)}
            </span>
            <ButtonLink href={`/orders/${o.id}`}>Pay now</ButtonLink>
            <ConfirmAction
              action={cancelOrderAction}
              fields={{ orderId: o.id }}
              label="Put back in cart"
              title="Put these back in your cart?"
              description="The unpaid order is cancelled. If you have already sent money for it, do not do this."
              confirmLabel="Put back"
              variant="ghost"
            />
          </li>
        ))}
      </ul>
    </section>
  )
  const lost = /^\d{1,2}$/.test(gone ?? '') ? Number(gone) : 0
  const note = lost > 0 && (
    <Alert tone="info" className="mb-5" plain>
      {lost === 1
        ? 'One item from that order is not sold any more, so we left it out.'
        : `${lost} items from that order are not sold any more, so we left them out.`}
    </Alert>
  )
  if (cart.empty) {
    const [feed, saved] = await Promise.all([homeFeed(area?.id ?? null), savedIds()])
    const ideas = feed ? (feed.deals.length > 2 ? feed.deals : feed.popular) : []
    return (
      <>
        <h1 className="mb-5 text-2xl font-bold sm:text-3xl">Your cart</h1>
        {note}
        {unpaid}
        <EmptyState
          title="Nothing in here yet"
          icon="bag"
          action={<ButtonLink href="/products">Start shopping</ButtonLink>}
        >
          What you add stays here for 30 days, even before you sign in.
        </EmptyState>
        {ideas.length > 0 && (
          <section aria-labelledby="ideas-h" className="mt-10">
            <SectionHead
              id="ideas-h"
              title={feed && feed.deals.length > 2 ? 'Deals ending soon' : 'Popular right now'}
              href={feed && feed.deals.length > 2 ? '/deals' : '/products'}
            />
            <ProductRow items={ideas} saved={saved} />
          </section>
        )}
      </>
    )
  }
  const troubled = cart.groups.filter((g) => g.problems.length > 0).length
  const stuck = troubled === cart.groups.length
  const off = cart.regular_kobo - cart.goods_kobo
  const checkout =
    owner === 'customer' ? '/checkout' : `/signup?next=${encodeURIComponent('/checkout')}`
  return (
    <>
      <h1 className="mb-5 text-2xl font-bold sm:text-3xl">Your cart</h1>
      {note}
      {unpaid}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="space-y-6">
          {cart.groups.map((g) => (
            <section
              key={g.vendor_id}
              aria-label={g.vendor_name}
              className="rounded-[1.5rem] border border-line px-4 pt-4 sm:px-6"
            >
              <div className="flex items-center gap-3 pb-1">
                <ShopInitial name={g.vendor_name} className="size-10 rounded-xl text-base" />
                <h2 className="min-w-0 flex-1 truncate font-sans text-lg font-bold tracking-normal">
                  <Link href={`/vendors/${g.vendor_slug}`} className="hover:underline">
                    {g.vendor_name}
                  </Link>
                </h2>
              </div>
              {g.is_food && !g.open_now && (
                <p className="mb-1 mt-2 rounded-2xl bg-warning-50 px-4 py-2.5 text-warning-700">
                  <b>Closed now. {opensAt(g.opens_at)}.</b> Food is cooked while the shop is open.
                </p>
              )}
              {g.problems
                .filter((p) => !named(p) && p.code !== 'vendor_closed')
                .map((p) => (
                  <p key={p.code} role="alert" className="mt-2 font-semibold text-danger-700">
                    {describeProblem(p)}
                  </p>
                ))}
              <ul className="divide-y divide-line">
                {g.lines.map((l) => {
                  const p = g.problems.find((x) => named(x) && about(l)(x))
                  const id = l.item_id ?? lineKey(l)
                  return (
                    <CartRow key={id} id={id} line={l} problem={p ? describeProblem(p) : null} />
                  )
                })}
              </ul>
              <FreeDelivery g={g} />
            </section>
          ))}
          <ButtonLink href="/products" variant="ghost">
            <Icon name="plus" size={18} /> Add more items
          </ButtonLink>
        </div>

        <section
          aria-label="Total"
          className="hidden rounded-[1.5rem] bg-surface p-6 lg:sticky lg:top-34 lg:block"
        >
          <dl className="space-y-2">
            {off > 0 && (
              <>
                <div className="flex justify-between">
                  <dt>Normal price</dt>
                  <dd className="nums">{formatNaira(cart.regular_kobo)}</dd>
                </div>
                <div className="flex justify-between font-semibold text-leaf-600">
                  <dt>You save</dt>
                  <dd className="nums">−{formatNaira(off)}</dd>
                </div>
              </>
            )}
            <div className="flex items-baseline justify-between">
              <dt className="font-bold">
                {cart.pieces} {cart.pieces === 1 ? 'item' : 'items'}
              </dt>
              <dd className="display text-2xl font-extrabold">{formatNaira(cart.goods_kobo)}</dd>
            </div>
          </dl>
          <p className="mb-5 mt-2 text-muted">
            Next you choose where it goes and see the delivery price, before you pay.
          </p>
          <CheckoutLink href={checkout} stuck={stuck} />
        </section>
      </div>
      <div className="buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 lg:hidden">
        <div className="mx-auto flex max-w-xl items-center gap-4">
          <p className="min-w-0">
            <span className="display block text-xl font-extrabold leading-tight">
              {formatNaira(cart.goods_kobo)}
            </span>
            <span className="block truncate text-sm text-muted">
              {off > 0 ? `You save ${formatNaira(off)}` : 'Before delivery'}
            </span>
          </p>
          <CheckoutLink href={checkout} stuck={stuck} />
        </div>
      </div>
    </>
  )
}

function CheckoutLink({ href, stuck }: { href: string; stuck: boolean }) {
  if (stuck)
    return (
      <p className="flex-1 rounded-[var(--radius-control)] bg-neutral-100 px-4 py-3.5 text-center font-semibold">
        Fix what is marked first
      </p>
    )
  return (
    <ButtonLink href={href} size="lg" className="w-full flex-1">
      Checkout
    </ButtonLink>
  )
}
