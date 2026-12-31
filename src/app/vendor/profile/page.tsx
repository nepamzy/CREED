import { shopPremises } from '@/server/modules/vendors-and-catalogue/premises'
import type { Metadata } from 'next'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/states'
import { OpenFromAddress } from '@/components/vendor/open-from-address'
import { OpenSwitch } from '@/components/vendor/open-switch'
import { SettingRow } from '@/components/vendor/setting-row'
import {
  AboutForm,
  AutoReadyForm,
  BannerForm,
  CategoriesForm,
  DeliveryForm,
  HoursForm,
  PlaceForm,
  PremisesForm,
  Team,
} from '@/components/vendor/shop-settings'
import { AUTO_READY_CHOICES } from '@/lib/auto-ready'
import { formatNaira } from '@/lib/money'
import { withArea } from '@/lib/place-words'
import { listAreas, listCategories } from '@/server/modules/shop/queries'
import { hoursByDay, WEEKDAYS } from '@/server/modules/vendors-and-catalogue/hours'
import { shopSettings, shopTeam } from '@/server/modules/vendors-and-catalogue/shop-desk'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'My shop' }

const hour = (t: string) => {
  const [h = 0, m = 0] = t.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`
}
/** "Monday to Saturday, 8 am to 6 pm" when all open days are the same, otherwise how many days it is open. */
function hoursInWords(days: Record<number, { from: string; to: string }[]>): string {
  const order = [1, 2, 3, 4, 5, 6, 0]
  const open = order.filter((d) => days[d]?.length)
  if (open.length === 0) return 'Not set, so your shop shows as closed'
  const first = days[open[0]!]!
  const text = first.map((h) => `${hour(h.from)} to ${hour(h.to)}`).join(' and ')
  const same = open.every((d) => JSON.stringify(days[d]) === JSON.stringify(first))
  if (!same) return `Open ${open.length} days a week, at different times`
  if (open.length === 7) return `Every day, ${text}`
  const at = open.map((d) => order.indexOf(d))
  const row = at.every((n, i) => i === 0 || n === at[i - 1]! + 1)
  return row && open.length > 1
    ? `${WEEKDAYS[open[0]!]} to ${WEEKDAYS[open.at(-1)!]}, ${text}`
    : `${open.map((d) => WEEKDAYS[d]).join(', ')}, ${text}`
}

export default async function MyShop() {
  const vendor = await getMyVendor()
  if (!vendor) return <ErrorState title="We could not load your shop" />
  const [{ shop, hours, banner }, areas, categories, team, premises] = await Promise.all([
    shopSettings(vendor.id),
    listAreas(),
    listCategories(),
    shopTeam(vendor.id),
    shopPremises(vendor.id),
  ])
  if (!shop)
    return <ErrorState title="We could not load your shop">Reload the page in a moment.</ErrorState>
  const owner = vendor.staff_role === 'owner'
  const days = hoursByDay(hours)
  const area = areas.find((a) => a.id === shop.area_id)?.name
  const mine = [
    categories.find((c) => c.slug === vendor.category_slug)?.id ?? null,
    ...(vendor.category_ids ?? []),
  ].filter((id, i, all) => id && all.indexOf(id) === i)
  const names = mine.map((id) => categories.find((c) => c.id === id)?.name).filter(Boolean)
  return (
    <>
      <OpenFromAddress />
      <PageHeader
        title="My shop"
        actions={
          vendor.status === 'approved' && (
            <>
              <ButtonLink href={`/vendors/${vendor.slug}`} variant="secondary">
                See it as a customer
              </ButtonLink>
              <OpenSwitch paused={shop.temporarily_closed} />
            </>
          )
        }
      />
      {!owner ? (
        <p className="rounded-[1.35rem] border border-line bg-card px-5 py-5 text-muted">
          Only the owner can change the shop. You can handle orders, items and handovers.
        </p>
      ) : (
        <div className="max-w-3xl overflow-hidden rounded-[1.35rem] border border-line bg-card">
          <SettingRow
            id="banner"
            icon="camera"
            title="Picture on top of your shop"
            value={banner ? 'Your own picture' : 'None yet'}
          >
            <BannerForm key={banner ?? 0} slug={vendor.slug} version={banner} />
          </SettingRow>
          <SettingRow
            id="about"
            icon="info"
            title="About, phone and preparation time"
            value={shop.description ?? 'Nothing written yet'}
          >
            <AboutForm shop={shop} />
          </SettingRow>
          <SettingRow
            id="categories"
            icon="tag"
            title="What you sell"
            value={names.join(', ') || 'Not chosen yet'}
          >
            <CategoriesForm categories={categories} start={mine} other={vendor.other_category} />
          </SettingRow>
          <SettingRow
            id="place"
            icon="pin"
            title="Where you are"
            value={
              (withArea(shop.pickup_location_text, area) ?? '') +
              (shop.lat === null ? '. Not on the map yet.' : '')
            }
          >
            <PlaceForm shop={shop} areas={areas} mapKey={process.env.ARCGIS_API_KEY ?? null} />
          </SettingRow>
          <SettingRow
            id="premises"
            icon="shield"
            title="Payment before delivery"
            value={
              !premises
                ? 'Off. Only for shops with a physical address'
                : premises.approved_at
                  ? premises.only
                    ? `On. Every customer pays ${premises.percent}% first`
                    : `On, at least ${premises.percent}% first`
                  : 'Waiting for Creed to visit your shop'
            }
          >
            <PremisesForm
              start={
                premises && {
                  address: premises.address,
                  number: premises.shop_number,
                  percent: premises.percent,
                }
              }
            />
          </SettingRow>
          <SettingRow
            id="delivery"
            icon="bike"
            title="Delivery"
            value={[
              `${shop.delivery_fee_kobo ? formatNaira(shop.delivery_fee_kobo) : 'Free'} delivery`,
              shop.free_delivery_over_kobo &&
                `free from ${formatNaira(shop.free_delivery_over_kobo)}`,
              shop.max_delivery_km && `up to ${shop.max_delivery_km} km`,
            ]
              .filter(Boolean)
              .join(', ')}
          >
            <DeliveryForm shop={shop} />
          </SettingRow>
          <SettingRow id="hours" icon="clock" title="Opening hours" value={hoursInWords(days)}>
            <HoursForm hours={days} />
          </SettingRow>
          <SettingRow
            id="ready"
            icon="bolt"
            title="Automatic ready"
            value={
              shop.auto_ready_enabled
                ? `On, ${AUTO_READY_CHOICES.find((c) => c.minutes === shop.auto_ready_minutes)?.label ?? `${shop.auto_ready_minutes} minutes`} after payment`
                : 'Off. You tap “Ready” yourself.'
            }
          >
            <AutoReadyForm enabled={shop.auto_ready_enabled} minutes={shop.auto_ready_minutes} />
          </SettingRow>
          <SettingRow
            id="team"
            icon="users"
            title="People who work here"
            value={
              team.length > 1
                ? team.map((p) => p.name ?? p.email).join(', ')
                : 'Only you. Add someone who helps you with orders.'
            }
          >
            <Team people={team} />
          </SettingRow>
        </div>
      )}
    </>
  )
}
