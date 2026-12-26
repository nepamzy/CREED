import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { redirect } from 'next/navigation'
import { ProductImage } from '@/components/shop/photo'
import { ProductRow } from '@/components/shop/product-tile'
import { SectionHead } from '@/components/shop/section-head'
import { ButtonLink } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { Pager } from '@/components/ui/pager'
import { EmptyState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { orderStage } from '@/lib/order-view'
import { lagosDate } from '@/lib/time'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { cameBack, isReference } from '@/server/modules/payments/came-back'
import { currentArea } from '@/server/modules/location/areas'
import {
  listItemsForOrders,
  listOrdersPage,
  type OrderItemRow,
  type OrderRow,
} from '@/server/modules/orders-and-state-machine/queries'
import { buyAgain, productCards, savedIds } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'My orders' }

const VIEWS = [
  ['all', 'All'],
  ['active', 'On the way'],
  ['finished', 'Finished'],
] as const

function OrderCard({
  o,
  items,
  photos,
}: {
  o: OrderRow
  items: OrderItemRow[]
  photos: Map<string, number | null>
}) {
  const stage = orderStage({
    status: o.status,
    fulfilment: o.fulfilment,
    paid: o.payment_timing === 'now',
  })
  const shown = items.slice(0, 3)
  const names = items.map((i) =>
    i.quantity > 1 ? `${i.quantity} ${i.product_name}` : i.product_name,
  )
  return (
    <article className="relative flex gap-4 rounded-[1.35rem] border border-line p-3.5 hover:border-line-strong sm:p-4">
      <span
        className={cn(
          'grid size-20 shrink-0 overflow-hidden rounded-2xl bg-neutral-100 sm:size-24',
          shown.length > 1 ? 'grid-cols-2 gap-0.5' : 'grid-cols-1',
        )}
      >
        {shown.map((i, n) => (
          <span
            key={i.id}
            className={cn('min-h-0 overflow-hidden', shown.length === 3 && n === 0 && 'row-span-2')}
          >
            <ProductImage
              id={i.product_id ?? ''}
              photo={i.product_id ? photos.get(i.product_id) : null}
              sizes="96px"
            />
          </span>
        ))}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-sans text-lg font-bold leading-snug tracking-normal">
          <Link
            href={`/orders/${o.id}`}
            className="after:absolute after:inset-0 after:content-['']"
          >
            <span
              className={cn(
                stage.mood === 'wait' && 'text-brand-700',
                stage.mood === 'done' && 'text-leaf-600',
              )}
            >
              {stage.title}
            </span>
          </Link>
        </h2>
        <p className="truncate">{names.join(', ')}</p>
        <p className="mt-1 text-sm text-muted">
          {o.vendor_name}, <span className="whitespace-nowrap">{lagosDate(o.created_at)}</span>
          <span className="sr-only">, order {o.order_number}</span>
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end justify-between">
        <span className="nums font-bold">{formatNaira(o.total_kobo)}</span>
        <Icon name="chevron-right" size={22} className="text-muted" />
      </div>
    </article>
  )
}

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; view?: string; reference?: string }>
}) {
  const sp = await searchParams
  const n = Number(sp.page)
  const page = Number.isInteger(n) && n >= 1 ? n : 1
  const view = VIEWS.some(([v]) => v === sp.view) ? sp.view! : 'all'
  const [area, who] = await Promise.all([currentArea(), loadPrincipal()])
  // back from Paystack, by way of the sign-in page
  if (typeof sp.reference === 'string' && isReference(sp.reference))
    redirect(await cameBack(sp.reference, who.userId!))
  const { orders, hasMore } = await listOrdersPage({
    customerId: who.userId!,
    page,
    pageSize: 15,
    ...(view === 'active' ? { finished: false } : view === 'finished' ? { finished: true } : {}),
  })
  const [items, again, saved] = await Promise.all([
    listItemsForOrders(orders.map((o) => o.id)),
    page === 1 && view === 'all' ? buyAgain(area?.id ?? null, 10) : [],
    savedIds(),
  ])
  const ids = [
    ...new Set(
      [...items.values()].flatMap((l) => l.slice(0, 3).flatMap((i) => i.product_id ?? [])),
    ),
  ]
  const cards = ids.length > 0 ? await productCards(ids, null) : []
  const photos = new Map((cards ?? []).map((c) => [c.id, c.photo]))

  if (orders.length === 0 && view === 'all' && page === 1)
    return (
      <>
        <h1 className="mb-6 text-3xl font-bold">My orders</h1>
        <EmptyState
          title="Nothing ordered yet"
          icon="package"
          action={<ButtonLink href="/">Start shopping</ButtonLink>}
        >
          What you buy shows up here, with a map while it is on its way.
        </EmptyState>
      </>
    )
  return (
    <>
      <h1 className="mb-5 text-3xl font-bold sm:text-4xl">My orders</h1>
      <nav aria-label="Which orders" className="mb-6 flex gap-2">
        {VIEWS.map(([v, label]) => (
          <Link
            key={v}
            href={v === 'all' ? '/orders' : `/orders?view=${v}`}
            aria-current={v === view ? 'page' : undefined}
            className={cn(
              'touch-target inline-flex items-center rounded-full px-4 font-semibold',
              v === view
                ? 'bg-ink text-white'
                : 'inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
      {orders.length === 0 ? (
        <p className="rounded-[1.35rem] bg-surface px-5 py-10 text-center text-muted">
          {view === 'active' ? 'Nothing is on its way right now.' : 'Nothing here yet.'}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {orders.map((o) => (
            <li key={o.id} className="min-w-0">
              <OrderCard o={o} items={items.get(o.id) ?? []} photos={photos} />
            </li>
          ))}
        </ul>
      )}
      <Pager
        basePath="/orders"
        page={page}
        hasMore={hasMore}
        params={{ view: view === 'all' ? undefined : view }}
      />
      {again.length > 0 && (
        <section aria-labelledby="again-h" className="mt-12">
          <SectionHead id="again-h" title="Buy it again" />
          <ProductRow items={again} saved={saved} />
        </section>
      )}
    </>
  )
}
