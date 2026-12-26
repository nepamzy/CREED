import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { ActionButton } from '@/components/forms/action-button'
import { photoUrl, ProductImage } from '@/components/shop/photo'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { PromoForm } from '@/components/vendor/promo-form'
import { PromoList } from '@/components/vendor/promo-list'
import { ShareKit } from '@/components/vendor/share-kit'
import { SponsorForm } from '@/components/vendor/sponsor-form'
import { StatusPicture } from '@/components/vendor/status-picture'
import { formatNaira } from '@/lib/money'
import { endsIn, percentOff } from '@/lib/shop-text'
import { siteUrl } from '@/lib/site'
import { lagosDateTime } from '@/lib/time'
import { listAreas } from '@/server/modules/shop/queries'
import { stopBoostAction } from '@/server/modules/vendors-and-catalogue/promote-actions'
import {
  boostList,
  promoList,
  shopItems,
  shopSettings,
} from '@/server/modules/vendors-and-catalogue/shop-desk'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Promote' }

export default async function Promote({
  searchParams,
}: {
  searchParams: Promise<{ paid?: string }>
}) {
  const [{ paid }, vendor] = await Promise.all([searchParams, getMyVendor()])
  if (!vendor) return <ErrorState title="We could not load your shop" />
  const owner = vendor.staff_role === 'owner'
  const [all, deals, promos, boosts, { shop }, areas] = await Promise.all([
    shopItems(vendor.id),
    shopItems(vendor.id, { show: 'deals' }),
    promoList(vendor.id),
    boostList(vendor.id),
    shopSettings(vendor.id),
    listAreas(),
  ])
  const area = areas.find((a) => a.id === shop?.area_id)?.name
  const url = `${siteUrl()}/vendors/${vendor.slug}`
  const onSale = (all?.rows ?? []).filter((i) => i.available && i.stock !== 0)
  // the picture shows what sells: things with a photo first, then the best sellers
  const forPicture = [...onSale]
    .sort((a, b) => Number(Boolean(b.photo)) - Number(Boolean(a.photo)) || b.sold - a.sold)
    .map((i) => ({
      id: i.id,
      name: i.name,
      price_kobo: i.price_kobo,
      deal_kobo: i.deal_kobo,
      photo: i.photo ? photoUrl(i.id, i.photo, 900) : null,
    }))
  const ads = (boosts?.boosts ?? []).slice(0, 8)
  return (
    <>
      <PageHeader title="Promote your shop" />
      {paid === '1' && (
        <Alert tone="success" title="Paid" className="mb-6">
          Your item is at the top now.
        </Alert>
      )}
      {paid === '0' && (
        <Alert tone="warning" title="We do not see your payment yet" className="mb-6">
          If money left your account, do not pay again: it starts by itself as soon as Paystack
          tells us. If you stopped the payment, you can try again below.
        </Alert>
      )}
      {vendor.status !== 'approved' && (
        <Alert tone="info" plain className="mb-6">
          Your link starts working as soon as your shop is approved.
        </Alert>
      )}
      <ShareKit name={vendor.name} url={url} poster={`/poster/${vendor.slug}`} />

      {forPicture.length > 0 && (
        <Section title="A picture for your WhatsApp Status" id="status" className="mt-10">
          <StatusPicture
            shop={{ name: vendor.name, area: area ? `${area}, Kaduna` : 'Kaduna', url }}
            items={forPicture}
          />
        </Section>
      )}

      <Section
        title="Deals"
        id="deals"
        className="mt-10"
        description="A lower price for a few days, with a tag and a clock on it. People look at the deals page first."
      >
        {deals && deals.rows.length > 0 && (
          <ul className="mb-4 overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {deals.rows.map((i) => (
              <li key={i.id} className="border-line not-first:border-t">
                <Link
                  href={`/vendor/catalogue/${i.id}`}
                  className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-surface"
                >
                  <span className="size-14 shrink-0 overflow-hidden rounded-xl">
                    <ProductImage id={i.id} photo={i.photo} sizes="56px" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{i.name}</span>
                    <span className="text-sm text-muted">{endsIn(i.deal_ends_at)}</span>
                  </span>
                  <span className="text-right">
                    <span className="display nums block font-bold">
                      {formatNaira(i.deal_kobo ?? i.price_kobo)}
                    </span>
                    <span className="text-sm font-bold text-brand-700">
                      {percentOff(i.price_kobo, i.deal_kobo ?? i.price_kobo)}% off
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <ButtonLink href="/vendor/catalogue" variant="secondary">
          <Icon name="tag" size={20} />{' '}
          {deals?.rows.length ? 'Put another item on deal' : 'Choose an item for a deal'}
        </ButtonLink>
      </Section>

      <Section
        title="Promo codes"
        id="codes"
        className="mt-10"
        description="Give one to your WhatsApp group, or write it on your nylon bags. You pay for the discount, and you see what each code brings in."
      >
        {promos.length > 0 && (
          <div className="mb-4">
            <PromoList promos={promos} owner="shop" />
          </div>
        )}
        {owner ? (
          <Card>
            <details open={promos.length === 0}>
              <summary className="touch-target flex cursor-pointer items-center font-bold text-brand-700">
                Make a new code
              </summary>
              <div className="pt-3">
                <PromoForm owner="shop" />
              </div>
            </details>
          </Card>
        ) : (
          <p className="text-muted">Only the owner of the shop can make codes.</p>
        )}
      </Section>

      {boosts?.enabled && (
        <Section
          title="Show an item at the top"
          id="top"
          className="mt-10"
          description={`Customers see it before everything else, on the home page and in its category. ${formatNaira(boosts.day_price_kobo)} a day.`}
        >
          {ads.length > 0 && (
            <ul className="mb-4 divide-y divide-line overflow-hidden rounded-[1.35rem] border border-line bg-card">
              {ads.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-center gap-2 font-bold">
                      {b.product}
                      <Badge tone={b.state === 'running' ? 'success' : 'neutral'}>
                        {b.state === 'running'
                          ? 'At the top'
                          : b.state === 'waiting'
                            ? 'Starts later'
                            : b.state === 'stopped'
                              ? 'Stopped'
                              : 'Finished'}
                      </Badge>
                    </p>
                    <p className="text-sm text-muted">
                      {b.taps} {b.taps === 1 ? 'person' : 'people'} tapped it, for{' '}
                      {formatNaira(b.price_kobo)}
                      {b.state === 'running' && `, until ${lagosDateTime(b.ends_at)}`}
                    </p>
                  </div>
                  {b.state === 'running' && (
                    <ActionButton
                      action={stopBoostAction}
                      fields={{ id: b.id }}
                      label="Stop"
                      size="sm"
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          {owner && vendor.status === 'approved' && onSale.length > 0 && (
            <Card>
              <SponsorForm
                items={onSale.map((i) => ({ id: i.id, name: i.name }))}
                dayPriceKobo={boosts.day_price_kobo}
                balanceKobo={boosts.balance_kobo}
              />
            </Card>
          )}
        </Section>
      )}
    </>
  )
}
