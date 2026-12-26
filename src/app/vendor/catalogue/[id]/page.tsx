import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import { ShareButton } from '@/components/shop/share-button'
import { Alert } from '@/components/ui/alert'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Icon } from '@/components/ui/icons'
import { DealForm } from '@/components/vendor/deal-form'
import { ItemForm } from '@/components/vendor/item-form'
import { SponsorForm } from '@/components/vendor/sponsor-form'
import { siteUrl } from '@/lib/site'
import { lagosDate, lagosDateTime } from '@/lib/time'
import { removeItemAction } from '@/server/modules/vendors-and-catalogue/item-actions'
import { itemFormData } from '@/server/modules/vendors-and-catalogue/item-page'
import {
  boostList,
  shopItem,
  shopItemPacks,
  shopItemSize,
} from '@/server/modules/vendors-and-catalogue/shop-desk'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Edit an item' }

const later = (v: string, days: number) => new Date(new Date(v).getTime() + days * 86_400_000)
const running = (ends: string) => new Date(ends).getTime() > Date.now()

export default async function EditItem({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ new?: string }>
}) {
  const [{ id }, { new: isNew }, vendor] = await Promise.all([params, searchParams, getMyVendor()])
  if (!vendor) notFound()
  const [item, packs, size] = await Promise.all([shopItem(id), shopItemPacks(id), shopItemSize(id)])
  if (!item || item.vendor_id !== vendor.id) notFound()
  const { boost, ...data } = await itemFormData(vendor)
  const boosts = boost && vendor.staff_role === 'owner' ? await boostList(vendor.id) : null
  const url = `${siteUrl()}/products/${item.id}`
  const live = vendor.status === 'approved' && item.available
  const deal = item.deal && running(item.deal.ends_at) ? item.deal : null
  const ad = boosts?.boosts.find((b) => b.product_id === item.id && b.state === 'running')
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Items', href: '/vendor/catalogue' }, { label: item.name }]}
        title={item.name}
        subtitle={
          [
            item.sold > 0 && `${item.sold} sold`,
            item.saved > 0 && `${item.saved} ${item.saved === 1 ? 'person' : 'people'} saved it`,
          ]
            .filter(Boolean)
            .join(', ') || undefined
        }
        actions={
          live && (
            <>
              <ButtonLink href={`/products/${item.id}`} variant="secondary">
                See it as a customer
              </ButtonLink>
              <ShareButton
                look="plain"
                url={url}
                title={item.name}
                text={`${item.name} at ${vendor.name}. Order it to your door:`}
              />
            </>
          )
        }
      />
      {isNew && (
        <Alert
          tone="success"
          title={live ? 'It is on sale' : 'It is saved'}
          className="mb-6 max-w-2xl"
        >
          {isNew === 'photo' && 'One photo did not arrive, so add it again below. '}
          {live
            ? 'Share it now, while it is new. '
            : 'Customers see it as soon as your shop is approved. '}
          <Link href="/vendor/catalogue/new" className="font-bold underline">
            Add the next item
          </Link>
        </Alert>
      )}
      <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <ItemForm packs={packs ?? undefined} size={size} key={item.id} item={item} {...data} />
        <aside aria-label="Sell more of it" className="max-w-2xl space-y-5 xl:sticky xl:top-20">
          <Card>
            <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
              <Icon name="tag" className="text-brand-700" /> Put it on deal
            </h2>
            {item.price_raised_at && !deal ? (
              <p className="text-muted">
                You raised this price on {lagosDate(item.price_raised_at)}. A deal can start from{' '}
                {lagosDate(later(item.price_raised_at, 7))}, so that customers can trust it.
              </p>
            ) : (
              <DealForm
                key={deal?.ends_at ?? 'none'}
                itemId={item.id}
                priceKobo={item.price_kobo}
                kinds={item.kinds.length > 0}
                commissionBps={data.commissionBps}
                deal={deal && { priceKobo: deal.price_kobo, ends: lagosDateTime(deal.ends_at) }}
              />
            )}
          </Card>
          {boosts?.enabled && live && (
            <Card>
              <h2 className="mb-1 flex items-center gap-2 text-lg font-bold">
                <Icon name="bolt" className="text-brand-700" /> Show it at the top
              </h2>
              {ad ? (
                <p className="text-muted">
                  It is at the top until {lagosDateTime(ad.ends_at)}. {ad.taps}{' '}
                  {ad.taps === 1 ? 'person' : 'people'} tapped it so far.
                </p>
              ) : (
                <>
                  <p className="mb-4 text-muted">
                    Customers see it first, on the home page and in its category.
                  </p>
                  <SponsorForm
                    itemId={item.id}
                    dayPriceKobo={boosts.day_price_kobo}
                    balanceKobo={boosts.balance_kobo}
                  />
                </>
              )}
            </Card>
          )}
          <ConfirmAction
            action={removeItemAction}
            fields={{ productId: item.id }}
            label="Remove this item"
            title={`Remove ${item.name}?`}
            description="Customers can no longer see or order it. Orders that were already placed stay as they are. To hide it only for a while, switch off “On sale” instead."
            confirmLabel="Remove it"
            danger
            variant="ghost"
            className="text-danger-700!"
          />
        </aside>
      </div>
    </>
  )
}
